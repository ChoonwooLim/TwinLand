from __future__ import annotations

import logging
from types import SimpleNamespace

import httpx
import pytest

from app.routers import vworld

PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01"
    b"\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
)
JPEG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
MOCK_SECRET_KEY = "MOCK-SECRET-VWORLD-KEY-DO-NOT-LEAK"
MOCK_DOMAIN = "twinland.twinverse.org"


@pytest.fixture(autouse=True)
def _reset_vworld_status_cache():
    vworld.clear_status_cache()
    yield
    vworld.clear_status_cache()


def _make_settings(
    *,
    vworld_api_key: str = MOCK_SECRET_KEY,
    vworld_registered_domain: str = MOCK_DOMAIN,
    cesium_ion_token: str = "MOCK-CESIUM-TOKEN",
) -> SimpleNamespace:
    return SimpleNamespace(
        vworld_api_key=vworld_api_key,
        vworld_registered_domain=vworld_registered_domain,
        cesium_ion_token=cesium_ion_token,
    )


def _install_mock_httpx(monkeypatch, handler):
    calls: list[dict[str, object]] = []

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            self.kwargs = kwargs

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url: str, params=None, headers=None):
            record = {
                "url": url,
                "params": dict(params) if params is not None else None,
                "headers": dict(headers) if headers is not None else {},
                "timeout": self.kwargs.get("timeout"),
            }
            calls.append(record)
            result = handler(record)
            if isinstance(result, BaseException):
                raise result
            return result

    monkeypatch.setattr(vworld.httpx, "AsyncClient", _FakeAsyncClient)
    return calls


# ---------------------------------------------------------------------------
# /api/vworld/config.js
# ---------------------------------------------------------------------------


def test_config_js_hides_vworld_key_and_preserves_cesium(client, monkeypatch):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())

    res = client.get("/api/vworld/config.js")
    assert res.status_code == 200
    assert "application/javascript" in res.headers["content-type"]
    assert "no-store" in res.headers["cache-control"]
    assert 'window.VWORLD_KEY = "server";' in res.text
    assert 'window.CESIUM_ION_TOKEN = "MOCK-CESIUM-TOKEN";' in res.text
    assert MOCK_SECRET_KEY not in res.text


@pytest.mark.parametrize("raw_key", ["", "   ", "PASTE_YOUR_KEY_HERE"])
def test_config_js_empty_marker_when_key_missing(client, monkeypatch, raw_key):
    monkeypatch.setattr(
        vworld,
        "get_settings",
        lambda: _make_settings(vworld_api_key=raw_key, cesium_ion_token="CESIUM-KEEP"),
    )

    res = client.get("/api/vworld/config.js")
    assert res.status_code == 200
    assert 'window.VWORLD_KEY = "";' in res.text
    assert 'window.CESIUM_ION_TOKEN = "CESIUM-KEEP";' in res.text


# ---------------------------------------------------------------------------
# /api/vworld/status
# ---------------------------------------------------------------------------


def test_status_missing_key_skips_network(client, monkeypatch):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings(vworld_api_key=""))
    calls = _install_mock_httpx(monkeypatch, lambda _req: AssertionError("should not call network"))

    res = client.get("/api/vworld/status")
    assert res.status_code == 200
    assert res.json() == {"available": False, "reason": "missing"}
    assert calls == []


def test_status_ok_probe_and_short_ttl_cache(client, monkeypatch):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    clock = {"now": 1000.0}
    monkeypatch.setattr(vworld.time, "monotonic", lambda: clock["now"])

    calls = _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.Response(
            200,
            json={"response": {"status": "OK", "result": {"point": {"x": "127.62", "y": "37.35"}}}},
        ),
    )

    res1 = client.get("/api/vworld/status")
    assert res1.status_code == 200
    assert res1.json() == {"available": True, "reason": "ok"}
    assert len(calls) == 1
    assert calls[0]["url"] == "https://api.vworld.kr/req/address"
    assert calls[0]["params"]["address"] == "경기도 여주시 북내면 상교리 384-18"
    assert calls[0]["params"]["key"] == MOCK_SECRET_KEY
    assert calls[0]["params"]["domain"] == MOCK_DOMAIN

    # Within TTL -> served from cache without another upstream call
    clock["now"] += 5.0
    res2 = client.get("/api/vworld/status")
    assert res2.status_code == 200
    assert res2.json() == {"available": True, "reason": "ok"}
    assert len(calls) == 1

    # Past TTL -> re-probes upstream
    clock["now"] += vworld.STATUS_CACHE_TTL_SECONDS + 1.0
    res3 = client.get("/api/vworld/status")
    assert res3.status_code == 200
    assert res3.json() == {"available": True, "reason": "ok"}
    assert len(calls) == 2


def test_status_expired_on_expire_key(client, monkeypatch):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.Response(
            200,
            json={
                "response": {
                    "status": "ERROR",
                    "error": {"code": "EXPIRE_KEY", "text": "인증키 만료"},
                }
            },
        ),
    )

    res = client.get("/api/vworld/status")
    assert res.status_code == 200
    assert res.json() == {"available": False, "reason": "expired"}
    assert MOCK_SECRET_KEY not in res.text


def test_status_invalid_on_incorrect_key(client, monkeypatch):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.Response(
            200,
            json={
                "response": {
                    "status": "ERROR",
                    "error": {"code": "INCORRECT_KEY", "text": "키 불일치"},
                }
            },
        ),
    )

    res = client.get("/api/vworld/status")
    assert res.status_code == 200
    assert res.json() == {"available": False, "reason": "invalid"}


def test_status_timeout_graceful_and_no_secret_leak(client, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.ReadTimeout(f"timeout for key={MOCK_SECRET_KEY}"),
    )

    res = client.get("/api/vworld/status")
    assert res.status_code == 200
    assert res.json() == {"available": False, "reason": "unavailable"}
    assert MOCK_SECRET_KEY not in res.text
    assert MOCK_SECRET_KEY not in caplog.text


# ---------------------------------------------------------------------------
# /api/vworld/wmts/{layer}/{z}/{y}/{x}.{ext}
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("layer", "ext", "payload", "expected_ct"),
    [
        ("Satellite", "jpeg", JPEG_BYTES, "image/jpeg"),
        ("Hybrid", "png", PNG_BYTES, "image/png"),
        ("Base", "png", PNG_BYTES, "image/png"),
    ],
)
def test_wmts_valid_tiles_fixed_host_no_auth_forwarding(
    client, monkeypatch, layer, ext, payload, expected_ct
):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    calls = _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.Response(200, content=payload, headers={"content-type": expected_ct}),
    )

    res = client.get(
        f"/api/vworld/wmts/{layer}/15/12694/28003.{ext}?url=https://evil.example&key=attacker",
        headers={"Authorization": "Bearer client-secret", "Cookie": "sid=private"},
    )
    assert res.status_code == 200
    assert res.content == payload
    assert res.headers["content-type"].startswith(expected_ct)
    assert res.headers["x-content-type-options"] == "nosniff"
    assert len(calls) == 1
    assert (
        calls[0]["url"]
        == f"https://api.vworld.kr/req/wmts/1.0.0/{MOCK_SECRET_KEY}/{layer}/15/12694/28003.{ext}"
    )
    assert calls[0]["params"] is None
    assert calls[0]["headers"] == {"Referer": f"https://{MOCK_DOMAIN}/"}


@pytest.mark.parametrize(
    "path",
    [
        "/api/vworld/wmts/EvilLayer/15/10/10.jpeg",
        "/api/vworld/wmts/Satellite/15/10/10.png",
        "/api/vworld/wmts/Hybrid/15/10/10.jpeg",
        "/api/vworld/wmts/Base/15/10/10.svg",
        "/api/vworld/wmts/Satellite/-1/0/0.jpeg",
        "/api/vworld/wmts/Satellite/20/0/0.jpeg",
        "/api/vworld/wmts/Satellite/0/1/0.jpeg",
        "/api/vworld/wmts/Satellite/15/32768/0.jpeg",
        "/api/vworld/wmts/Satellite/15/0/-1.jpeg",
    ],
)
def test_wmts_rejects_invalid_layer_format_zoom_or_range(client, monkeypatch, path):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    calls = _install_mock_httpx(monkeypatch, lambda _req: AssertionError("should not call network"))

    res = client.get(path)
    assert res.status_code == 400
    assert calls == []


def test_wmts_rejects_non_image_or_corrupt_upstream(client, monkeypatch):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.Response(
            200,
            content=b"<ServiceException>EXPIRE_KEY</ServiceException>",
            headers={"content-type": "text/xml"},
        ),
    )

    res = client.get("/api/vworld/wmts/Satellite/15/12694/28003.jpeg")
    assert res.status_code == 502
    assert "EXPIRE_KEY" not in res.text
    assert MOCK_SECRET_KEY not in res.text

    # Spoofed image header with non-image body is also rejected
    _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.Response(
            200,
            content=b"<html>not a png</html>",
            headers={"content-type": "image/png"},
        ),
    )
    res2 = client.get("/api/vworld/wmts/Base/15/12694/28003.png")
    assert res2.status_code == 502


def test_wmts_network_failure_is_silent_without_secret_leak(client, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.ConnectError(f"failed https://api.vworld.kr/req/wmts/1.0.0/{MOCK_SECRET_KEY}/Satellite/15/1/1.jpeg"),
    )

    res = client.get("/api/vworld/wmts/Satellite/15/12694/28003.jpeg")
    assert res.status_code == 502
    assert MOCK_SECRET_KEY not in res.text
    assert MOCK_SECRET_KEY not in caplog.text


# ---------------------------------------------------------------------------
# /api/vworld/wms
# ---------------------------------------------------------------------------


def test_wms_valid_leaflet_overlay_request(client, monkeypatch):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    calls = _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.Response(200, content=PNG_BYTES, headers={"content-type": "image/png"}),
    )

    res = client.get(
        "/api/vworld/wms",
        params={
            "service": "WMS",
            "request": "GetMap",
            "layers": "lp_pa_cbnd_bubun",
            "styles": "",
            "format": "image/png",
            "transparent": "true",
            "version": "1.3.0",
            "width": "256",
            "height": "256",
            "crs": "EPSG:3857",
            "bbox": "14200000,4480000,14210000,4490000",
            "key": "attacker-supplied-key",
        },
        headers={"Authorization": "Bearer do-not-forward"},
    )
    assert res.status_code == 200
    assert res.content == PNG_BYTES
    assert res.headers["content-type"].startswith("image/png")
    assert res.headers["x-content-type-options"] == "nosniff"
    assert len(calls) == 1
    assert calls[0]["url"] == "https://api.vworld.kr/req/wms"
    assert calls[0]["params"]["key"] == MOCK_SECRET_KEY
    assert calls[0]["params"]["domain"] == MOCK_DOMAIN
    assert calls[0]["params"]["layers"] == "lp_pa_cbnd_bubun"
    assert calls[0]["headers"] == {"Referer": f"https://{MOCK_DOMAIN}/"}


@pytest.mark.parametrize(
    "params",
    [
        {"layers": "unknown_layer", "width": "256", "height": "256", "bbox": "14200000,4480000,14210000,4490000"},
        {"layers": "lp_pa_cbnd_bubun", "width": "256", "height": "256", "bbox": "14200000,4480000,14210000,4490000", "url": "https://evil.test"},
        {"layers": "lp_pa_cbnd_bubun", "width": "256", "height": "256", "bbox": "14200000,4480000,14210000,4490000", "sld": "http://169.254.169.254/latest"},
        {"layers": "lp_pa_cbnd_bubun", "request": "GetCapabilities", "width": "256", "height": "256", "bbox": "14200000,4480000,14210000,4490000"},
        {"layers": "lp_pa_cbnd_bubun", "format": "text/xml", "width": "256", "height": "256", "bbox": "14200000,4480000,14210000,4490000"},
        {"layers": "lp_pa_cbnd_bubun", "version": "9.9.9", "width": "256", "height": "256", "bbox": "14200000,4480000,14210000,4490000"},
        {"layers": "lp_pa_cbnd_bubun", "crs": "EPSG:9999", "width": "256", "height": "256", "bbox": "14200000,4480000,14210000,4490000"},
        {"layers": "lp_pa_cbnd_bubun", "width": "2048", "height": "256", "bbox": "14200000,4480000,14210000,4490000"},
        {"layers": "lp_pa_cbnd_bubun", "width": "256", "height": "256", "bbox": "14210000,4480000,14200000,4490000"},
        {"layers": "lp_pa_cbnd_bubun", "width": "256", "height": "256", "bbox": "nan,4480000,14210000,4490000"},
    ],
)
def test_wms_rejects_disallowed_fields_layers_or_ranges(client, monkeypatch, params):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    calls = _install_mock_httpx(monkeypatch, lambda _req: AssertionError("should not call network"))

    res = client.get("/api/vworld/wms", params=params)
    assert res.status_code == 400
    assert calls == []


def test_wms_rejects_xml_exception_response(client, monkeypatch):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.Response(
            200,
            content=b"<ServiceExceptionReport><ServiceException>EXPIRE_KEY</ServiceException></ServiceExceptionReport>",
            headers={"content-type": "application/vnd.ogc.se_xml"},
        ),
    )

    res = client.get(
        "/api/vworld/wms",
        params={
            "layers": "lt_c_uq161",
            "width": "256",
            "height": "256",
            "crs": "EPSG:3857",
            "bbox": "14200000,4480000,14210000,4490000",
        },
    )
    assert res.status_code == 502
    assert "ServiceException" not in res.text
    assert MOCK_SECRET_KEY not in res.text


def test_wms_timeout_does_not_leak_secret(client, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.ReadTimeout(f"wms timeout key={MOCK_SECRET_KEY}"),
    )

    res = client.get(
        "/api/vworld/wms",
        params={
            "layers": "lt_c_forest",
            "width": "256",
            "height": "256",
            "crs": "EPSG:3857",
            "bbox": "14200000,4480000,14210000,4490000",
        },
    )
    assert res.status_code == 504
    assert MOCK_SECRET_KEY not in res.text
    assert MOCK_SECRET_KEY not in caplog.text


# ---------------------------------------------------------------------------
# Existing /address, /data, /ned/{endpoint} contracts preserved
# ---------------------------------------------------------------------------


def test_existing_address_data_ned_proxies_preserve_contract_and_inject_server_key(client, monkeypatch):
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    calls = _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.Response(200, json={"response": {"status": "OK"}}),
    )

    r_addr = client.get("/api/vworld/address", params={"address": "경기도 여주시 북내면 상교리 384-18", "key": "server"})
    assert r_addr.status_code == 200
    assert r_addr.json() == {"response": {"status": "OK"}}

    r_data = client.get("/api/vworld/data", params={"data": "LP_PA_CBND_BUBUN", "key": "server"})
    assert r_data.status_code == 200

    r_ned = client.get("/api/vworld/ned/getLandCharacteristics", params={"pnu": "4167035024103840018"})
    assert r_ned.status_code == 200

    assert len(calls) == 3
    assert calls[0]["url"] == "https://api.vworld.kr/req/address"
    assert calls[1]["url"] == "https://api.vworld.kr/req/data"
    assert calls[2]["url"] == "https://api.vworld.kr/ned/data/getLandCharacteristics"
    for call in calls:
        assert call["params"]["key"] == MOCK_SECRET_KEY
        assert call["params"]["domain"] == MOCK_DOMAIN


def test_existing_address_timeout_hides_secret(client, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    monkeypatch.setattr(vworld, "get_settings", lambda: _make_settings())
    _install_mock_httpx(
        monkeypatch,
        lambda _req: httpx.ReadTimeout(f"address timeout key={MOCK_SECRET_KEY}"),
    )

    res = client.get("/api/vworld/address", params={"address": "경기도 여주시 북내면 상교리 384-18"})
    assert res.status_code == 504
    assert MOCK_SECRET_KEY not in res.text
    assert MOCK_SECRET_KEY not in caplog.text


def test_map_street_browser_config_is_requested_only_on_demand(client, monkeypatch):
    settings = _make_settings()
    settings.twinland_street_key = "browser-key-fixture"
    monkeypatch.setattr(vworld, "get_settings", lambda: settings)
    assert settings.twinland_street_key not in client.get("/api/vworld/config.js").text
    url = "/api/vworld/street-config"
    assert client.get(url).status_code == 403
    headers = {"X-TwinLand-Map": "street", "Sec-Fetch-Site": "cross-site"}
    assert client.get(url, headers=headers).status_code == 403
    headers["Sec-Fetch-Site"] = "same-origin"
    response = client.get(url, headers=headers)
    assert response.json() == {"key": settings.twinland_street_key}
    assert "no-store" in response.headers["cache-control"]
    assert response.headers["cross-origin-resource-policy"] == "same-origin"
    settings.twinland_street_key = ""
    assert client.get(url, headers=headers).json() == {"key": ""}
