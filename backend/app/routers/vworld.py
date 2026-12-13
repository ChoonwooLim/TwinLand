from __future__ import annotations

import hashlib
import json
import logging
import math
import re
import time

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import PlainTextResponse, Response

from ..core.config import get_settings

router = APIRouter(prefix="/api/vworld", tags=["vworld"])
logger = logging.getLogger(__name__)

VWORLD_BASE = "https://api.vworld.kr/req"
VWORLD_NED_BASE = "https://api.vworld.kr/ned/data"

STATUS_PROBE_ADDRESS = "경기도 여주시 북내면 상교리 384-18"
STATUS_CACHE_TTL_SECONDS = 30.0
STATUS_TIMEOUT = httpx.Timeout(5.0, connect=3.0)
TILE_TIMEOUT = httpx.Timeout(10.0, connect=4.0)

WMTS_MIN_ZOOM = 0
WMTS_MAX_ZOOM = 19
WMTS_LAYER_EXTS: dict[str, str] = {
    "Satellite": "jpeg",
    "Hybrid": "png",
    "Base": "png",
}
EXT_MEDIA_TYPES: dict[str, str] = {
    "jpeg": "image/jpeg",
    "png": "image/png",
}

ALLOWED_WMS_LAYERS: frozenset[str] = frozenset({
    "lp_pa_cbnd_bubun",
    "lt_c_uq161",
    "lt_c_uq162",
    "lt_c_uq163",
    "lt_c_landuse",
    "lt_c_damden",
    "lt_c_ecoltm",
    "lt_c_kemp",
    "lt_c_ud801",
    "lt_c_waprl",
    "lt_c_wkmstrm",
    "lt_c_asetl",
    "lt_c_ascult",
    "lt_l_moctlink",
    "lt_l_rwrlline",
    "lt_c_forest",
    "lt_c_umsatang",
    "lt_c_umhilmos",
    "lt_c_axisalko",
    "lt_c_uu401",
})
WMS_ALLOWED_PARAMS: frozenset[str] = frozenset({
    "service",
    "request",
    "layers",
    "styles",
    "format",
    "transparent",
    "version",
    "width",
    "height",
    "crs",
    "srs",
    "bbox",
})
WMS_IGNORED_PARAMS: frozenset[str] = frozenset({"key", "domain"})
WMS_ALLOWED_VERSIONS: frozenset[str] = frozenset({"1.3.0", "1.1.1"})
WMS_ALLOWED_FORMATS: frozenset[str] = frozenset({"image/png", "image/jpeg"})
WMS_ALLOWED_CRS: frozenset[str] = frozenset({"EPSG:3857", "EPSG:4326", "EPSG:900913"})
WMS_MIN_DIM = 1
WMS_MAX_DIM = 1024
WMS_MAX_LAYERS = 5
MERCATOR_MAX_EXTENT = 20040000.0

ALLOWED_IMAGE_MEDIA_TYPES: frozenset[str] = frozenset({"image/png", "image/jpeg"})
MAX_IMAGE_BYTES = 10 * 1024 * 1024
NED_ENDPOINT_RE = re.compile(r"^[A-Za-z0-9_]{1,64}$")

_INVALID_KEY_CODES: frozenset[str] = frozenset({
    "INCORRECT_KEY",
    "INVALID_KEY",
    "UNREGISTERED_KEY",
    "NOT_FOUND_KEY",
    "KEY_ERROR",
    "INVALID_DOMAIN",
    "UNREGISTERED_DOMAIN",
    "UNAUTHORIZED",
    "AUTH_ERROR",
})

_status_cache: dict[str, tuple[float, dict[str, object]]] = {}


def clear_status_cache() -> None:
    _status_cache.clear()


def _configured_api_key(settings) -> str:
    key = (getattr(settings, "vworld_api_key", "") or "").strip()
    if not key or key == "PASTE_YOUR_KEY_HERE":
        return ""
    return key


def _registered_domain(settings) -> str:
    return (getattr(settings, "vworld_registered_domain", "") or "").strip()


def _vworld_headers(domain: str) -> dict[str, str]:
    if not domain:
        return {}
    if domain.startswith(("http://", "https://")):
        return {"Referer": domain.rstrip("/") + "/"}
    return {"Referer": f"https://{domain}/"}


def _status_cache_key(api_key: str, domain: str) -> str:
    return hashlib.sha256(f"{api_key}\0{domain}".encode("utf-8")).hexdigest()


def _classify_status_response(resp: httpx.Response) -> dict[str, object]:
    try:
        payload = resp.json()
    except ValueError:
        if b"EXPIRE_KEY" in resp.content:
            return {"available": False, "reason": "expired"}
        if resp.status_code in (401, 403):
            return {"available": False, "reason": "invalid"}
        return {"available": False, "reason": "unavailable"}

    if isinstance(payload, dict):
        body = payload.get("response")
        if isinstance(body, dict):
            status = str(body.get("status") or "").upper()
            if status == "OK":
                return {"available": True, "reason": "ok"}
            if status == "ERROR":
                err = body.get("error")
                code = str(err.get("code") or "").upper() if isinstance(err, dict) else ""
                if code == "EXPIRE_KEY" or "EXPIRE" in code:
                    return {"available": False, "reason": "expired"}
                if code in _INVALID_KEY_CODES or "KEY" in code or "DOMAIN" in code:
                    return {"available": False, "reason": "invalid"}
                return {"available": False, "reason": "unavailable"}

    if resp.status_code in (401, 403):
        return {"available": False, "reason": "invalid"}
    return {"available": False, "reason": "unavailable"}


def _normalize_image_media_type(raw_content_type: str | None) -> str:
    media = (raw_content_type or "").split(";", 1)[0].strip().lower()
    if media == "image/jpg":
        return "image/jpeg"
    return media


def _matches_image_magic(content: bytes, media_type: str) -> bool:
    if media_type == "image/png":
        return content.startswith(b"\x89PNG\r\n\x1a\n")
    if media_type == "image/jpeg":
        return content.startswith(b"\xff\xd8\xff")
    return False


def _validate_image_response(resp: httpx.Response, expected_media_type: str) -> Response:
    if resp.status_code == 404:
        raise HTTPException(status_code=404, detail="Map tile not found")
    if resp.status_code != 200:
        logger.warning("VWorld image upstream returned HTTP %s", resp.status_code)
        raise HTTPException(status_code=502, detail="Upstream map service unavailable")

    media_type = _normalize_image_media_type(resp.headers.get("content-type"))
    if media_type not in ALLOWED_IMAGE_MEDIA_TYPES or media_type != expected_media_type:
        logger.warning(
            "VWorld image upstream rejected content-type=%s expected=%s",
            media_type or "empty",
            expected_media_type,
        )
        raise HTTPException(status_code=502, detail="Invalid upstream image response")

    content = resp.content
    if not content or len(content) > MAX_IMAGE_BYTES or not _matches_image_magic(content, media_type):
        logger.warning("VWorld image upstream rejected invalid payload bytes=%d", len(content))
        raise HTTPException(status_code=502, detail="Invalid upstream image response")

    return Response(
        content=content,
        status_code=200,
        media_type=media_type,
        headers={"X-Content-Type-Options": "nosniff"},
    )


def _parse_int_dim(raw: str | None, name: str) -> int:
    if raw is None or not raw.strip():
        raise HTTPException(status_code=400, detail=f"Missing WMS {name}")
    try:
        value = int(raw)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid WMS {name}")
    if value < WMS_MIN_DIM or value > WMS_MAX_DIM:
        raise HTTPException(status_code=400, detail=f"WMS {name} out of range")
    return value


def _validate_wms_bbox(raw: str | None, crs: str, version: str) -> str:
    if raw is None or not raw.strip():
        raise HTTPException(status_code=400, detail="Missing WMS bbox")
    parts = [p.strip() for p in raw.split(",")]
    if len(parts) != 4:
        raise HTTPException(status_code=400, detail="Invalid WMS bbox")
    try:
        minx, miny, maxx, maxy = (float(p) for p in parts)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid WMS bbox")

    vals = (minx, miny, maxx, maxy)
    if not all(math.isfinite(v) for v in vals) or minx >= maxx or miny >= maxy:
        raise HTTPException(status_code=400, detail="Invalid WMS bbox range")

    if crs == "EPSG:4326":
        if version == "1.3.0":
            x_limit, y_limit = 90.0, 180.0
        else:
            x_limit, y_limit = 180.0, 90.0
        if not (-x_limit <= minx <= x_limit and -x_limit <= maxx <= x_limit):
            raise HTTPException(status_code=400, detail="WMS bbox out of range")
        if not (-y_limit <= miny <= y_limit and -y_limit <= maxy <= y_limit):
            raise HTTPException(status_code=400, detail="WMS bbox out of range")
    else:
        if any(abs(v) > MERCATOR_MAX_EXTENT for v in vals):
            raise HTTPException(status_code=400, detail="WMS bbox out of range")

    return f"{minx},{miny},{maxx},{maxy}"


def _build_validated_wms_params(request: Request) -> tuple[dict[str, str], str]:
    raw_params: dict[str, str] = {}
    for key, value in request.query_params.multi_items():
        lk = key.lower()
        if lk in WMS_IGNORED_PARAMS:
            continue
        if lk not in WMS_ALLOWED_PARAMS:
            raise HTTPException(status_code=400, detail="Unsupported WMS parameter")
        if lk in raw_params:
            raise HTTPException(status_code=400, detail="Duplicate WMS parameter")
        raw_params[lk] = value

    service = raw_params.get("service", "WMS").strip().upper()
    if service != "WMS":
        raise HTTPException(status_code=400, detail="Invalid WMS service")

    wms_request = raw_params.get("request", "GetMap").strip()
    if wms_request.lower() != "getmap":
        raise HTTPException(status_code=400, detail="Unsupported WMS request")

    version = raw_params.get("version", "1.3.0").strip()
    if version not in WMS_ALLOWED_VERSIONS:
        raise HTTPException(status_code=400, detail="Unsupported WMS version")

    raw_layers = raw_params.get("layers", "").strip()
    layers = [item.strip().lower() for item in raw_layers.split(",") if item.strip()]
    if not layers or len(layers) > WMS_MAX_LAYERS or any(layer not in ALLOWED_WMS_LAYERS for layer in layers):
        raise HTTPException(status_code=400, detail="Unsupported WMS layer")

    raw_styles = raw_params.get("styles", "").strip()
    if raw_styles:
        styles = [item.strip().lower() for item in raw_styles.split(",") if item.strip()]
        if len(styles) > WMS_MAX_LAYERS or any(style not in ALLOWED_WMS_LAYERS for style in styles):
            raise HTTPException(status_code=400, detail="Unsupported WMS styles")
        styles_value = ",".join(styles)
    else:
        styles_value = ""

    fmt = raw_params.get("format", "image/png").strip().lower()
    if fmt == "image/jpg":
        fmt = "image/jpeg"
    if fmt not in WMS_ALLOWED_FORMATS:
        raise HTTPException(status_code=400, detail="Unsupported WMS format")

    transparent = raw_params.get("transparent", "true").strip().lower()
    if transparent not in ("true", "false"):
        raise HTTPException(status_code=400, detail="Invalid WMS transparent value")

    width = _parse_int_dim(raw_params.get("width"), "width")
    height = _parse_int_dim(raw_params.get("height"), "height")

    crs_key = "crs" if version == "1.3.0" else "srs"
    raw_crs = (raw_params.get(crs_key) or raw_params.get("crs") or raw_params.get("srs") or "EPSG:3857").strip().upper()
    if raw_crs not in WMS_ALLOWED_CRS:
        raise HTTPException(status_code=400, detail="Unsupported WMS CRS")

    bbox = _validate_wms_bbox(raw_params.get("bbox"), raw_crs, version)

    upstream_params: dict[str, str] = {
        "service": "WMS",
        "request": "GetMap",
        "version": version,
        "layers": ",".join(layers),
        "styles": styles_value,
        "format": fmt,
        "transparent": transparent,
        "width": str(width),
        "height": str(height),
        crs_key: raw_crs,
        "bbox": bbox,
    }
    return upstream_params, fmt


@router.get("/config.js", response_class=PlainTextResponse)
def vworld_config_js():
    s = get_settings()
    marker = "server" if _configured_api_key(s) else ""
    body = (
        f"window.VWORLD_KEY = {json.dumps(marker)};\n"
        f"window.CESIUM_ION_TOKEN = {json.dumps(s.cesium_ion_token or '')};\n"
    )
    return Response(
        content=body,
        media_type="application/javascript; charset=utf-8",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/street-config")
def street_config(request: Request):
    # Browser Maps JS credential only. Load on demand and keep it out of
    # static bundles, owner data and the initial Leaflet/Cesium config.
    if request.headers.get("sec-fetch-site") not in (None, "same-origin") or request.headers.get("x-twinland-map") != "street":
        raise HTTPException(status_code=403, detail="Same-origin map requests only")
    return Response(
        content=json.dumps({"key": get_settings().twinland_street_key or ""}),
        media_type="application/json",
        headers={"Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin"},
    )


@router.get("/status")
async def vworld_status():
    s = get_settings()
    api_key = _configured_api_key(s)
    if not api_key:
        return {"available": False, "reason": "missing"}

    domain = _registered_domain(s)
    cache_key = _status_cache_key(api_key, domain)
    now = time.monotonic()
    cached = _status_cache.get(cache_key)
    if cached and cached[0] > now:
        return dict(cached[1])

    params: dict[str, str] = {
        "service": "address",
        "request": "getcoord",
        "version": "2.0",
        "crs": "epsg:4326",
        "address": STATUS_PROBE_ADDRESS,
        "type": "PARCEL",
        "format": "json",
        "errorformat": "json",
        "key": api_key,
    }
    if domain:
        params["domain"] = domain

    try:
        async with httpx.AsyncClient(timeout=STATUS_TIMEOUT) as client:
            resp = await client.get(
                f"{VWORLD_BASE}/address",
                params=params,
                headers=_vworld_headers(domain),
            )
        result = _classify_status_response(resp)
    except (httpx.TimeoutException, httpx.RequestError) as exc:
        logger.warning("VWorld status probe failed: %s", type(exc).__name__)
        result = {"available": False, "reason": "unavailable"}

    if len(_status_cache) >= 16:
        _status_cache.clear()
    _status_cache[cache_key] = (now + STATUS_CACHE_TTL_SECONDS, result)
    return dict(result)


@router.get("/wmts/{layer}/{z}/{y}/{x}.{ext}")
async def vworld_wmts_tile(layer: str, z: int, y: int, x: int, ext: str):
    expected_ext = WMTS_LAYER_EXTS.get(layer)
    if not expected_ext:
        raise HTTPException(status_code=400, detail="Unsupported WMTS layer")
    if ext != expected_ext:
        raise HTTPException(status_code=400, detail="Unsupported WMTS tile format")
    if z < WMTS_MIN_ZOOM or z > WMTS_MAX_ZOOM:
        raise HTTPException(status_code=400, detail="WMTS zoom out of range")
    max_coord = (1 << z) - 1
    if x < 0 or x > max_coord or y < 0 or y > max_coord:
        raise HTTPException(status_code=400, detail="WMTS tile coordinate out of range")

    s = get_settings()
    api_key = _configured_api_key(s)
    if not api_key:
        raise HTTPException(status_code=503, detail="VWORLD_API_KEY not configured")

    domain = _registered_domain(s)
    upstream_url = f"{VWORLD_BASE}/wmts/1.0.0/{api_key}/{layer}/{z}/{y}/{x}.{ext}"
    try:
        async with httpx.AsyncClient(timeout=TILE_TIMEOUT) as client:
            resp = await client.get(upstream_url, headers=_vworld_headers(domain))
    except httpx.TimeoutException as exc:
        logger.warning("VWorld WMTS timeout layer=%s z=%d: %s", layer, z, type(exc).__name__)
        raise HTTPException(status_code=504, detail="Upstream map tile timed out")
    except httpx.RequestError as exc:
        logger.warning("VWorld WMTS request error layer=%s z=%d: %s", layer, z, type(exc).__name__)
        raise HTTPException(status_code=502, detail="Upstream map service unavailable")

    return _validate_image_response(resp, EXT_MEDIA_TYPES[ext])


@router.get("/wms")
async def vworld_wms_tile(request: Request):
    params, expected_media_type = _build_validated_wms_params(request)

    s = get_settings()
    api_key = _configured_api_key(s)
    if not api_key:
        raise HTTPException(status_code=503, detail="VWORLD_API_KEY not configured")

    domain = _registered_domain(s)
    params["key"] = api_key
    if domain:
        params["domain"] = domain

    try:
        async with httpx.AsyncClient(timeout=TILE_TIMEOUT) as client:
            resp = await client.get(
                f"{VWORLD_BASE}/wms",
                params=params,
                headers=_vworld_headers(domain),
            )
    except httpx.TimeoutException as exc:
        logger.warning("VWorld WMS timeout layers=%s: %s", params["layers"], type(exc).__name__)
        raise HTTPException(status_code=504, detail="Upstream map overlay timed out")
    except httpx.RequestError as exc:
        logger.warning("VWorld WMS request error layers=%s: %s", params["layers"], type(exc).__name__)
        raise HTTPException(status_code=502, detail="Upstream map service unavailable")

    return _validate_image_response(resp, expected_media_type)


def _prepare_vworld_params(request: Request) -> tuple[dict[str, str], dict[str, str]]:
    """키/도메인을 서버 측 설정으로 강제한다. VWorld 는 query 의 `domain` 이
    발급 시 등록한 서비스 URL 호스트명과 일치해야 하므로, 브라우저가 localhost
    등에서 호출하더라도 백엔드가 등록 도메인으로 덮어써야 INCORRECT_KEY 를 피한다.
    """
    s = get_settings()
    api_key = _configured_api_key(s)
    if not api_key:
        raise HTTPException(status_code=503, detail="VWORLD_API_KEY not configured")
    params = dict(request.query_params)
    params["key"] = api_key
    domain = _registered_domain(s)
    if domain:
        params["domain"] = domain
    return params, _vworld_headers(domain)


@router.get("/address")
async def vworld_address_proxy(request: Request):
    params, headers = _prepare_vworld_params(request)
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            r = await client.get(f"{VWORLD_BASE}/address", params=params, headers=headers)
    except httpx.TimeoutException as exc:
        logger.warning("VWorld address proxy timeout: %s", type(exc).__name__)
        raise HTTPException(status_code=504, detail="Upstream VWorld request timed out")
    except httpx.RequestError as exc:
        logger.warning("VWorld address proxy failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="Upstream VWorld service unavailable")
    return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type", "application/json"))


@router.get("/data")
async def vworld_data_proxy(request: Request):
    params, headers = _prepare_vworld_params(request)
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.get(f"{VWORLD_BASE}/data", params=params, headers=headers)
    except httpx.TimeoutException as exc:
        logger.warning("VWorld data proxy timeout: %s", type(exc).__name__)
        raise HTTPException(status_code=504, detail="Upstream VWorld request timed out")
    except httpx.RequestError as exc:
        logger.warning("VWorld data proxy failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="Upstream VWorld service unavailable")
    return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type", "application/json"))


# NED (Nationwide Essential Data) 서비스 — 토지특성/소유/공시지가 등 PNU 기반 조회
# 예: /api/vworld/ned/getLandCharacteristics?pnu=...&stdrYear=2024&format=json
@router.get("/ned/{endpoint}")
async def vworld_ned_proxy(endpoint: str, request: Request):
    if not NED_ENDPOINT_RE.fullmatch(endpoint):
        raise HTTPException(status_code=400, detail="Invalid NED endpoint")
    params, headers = _prepare_vworld_params(request)
    params.setdefault("format", "json")
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.get(f"{VWORLD_NED_BASE}/{endpoint}", params=params, headers=headers)
    except httpx.TimeoutException as exc:
        logger.warning("VWorld NED proxy timeout endpoint=%s: %s", endpoint, type(exc).__name__)
        raise HTTPException(status_code=504, detail="Upstream VWorld request timed out")
    except httpx.RequestError as exc:
        logger.warning("VWorld NED proxy failed endpoint=%s: %s", endpoint, type(exc).__name__)
        raise HTTPException(status_code=502, detail="Upstream VWorld service unavailable")
    return Response(content=r.content, status_code=r.status_code, media_type=r.headers.get("content-type", "application/json"))
