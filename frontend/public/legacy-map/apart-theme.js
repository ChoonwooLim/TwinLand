/* ==========================================================================
   Twinverse Apart — Theme Enhancement & Localization (Plain JS)
   Loaded after all legacy-map JS only when ?theme=apart (&lang=ko|en).
   - Removes cartoon emojis from toolbar, sidebar, and primary controls
     using crisp inline SVG glyphs and clean editorial typography.
   - Applies concise English localization on ?lang=en using safe text-node
     updates without clobbering IDs, event listeners, or dynamic statuses.
   ========================================================================== */

(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search || '');
  var themeParam = (params.get('theme') || '').toLowerCase();
  var isApart = themeParam === 'apart' || document.documentElement.dataset.theme === 'apart';
  if (!isApart) return;

  var langParam = (params.get('lang') || document.documentElement.lang || 'ko').toLowerCase();
  var isEn = langParam === 'en' || langParam.indexOf('en-') === 0;

  document.documentElement.dataset.theme = 'apart';
  document.documentElement.dataset.apartLang = isEn ? 'en' : 'ko';
  document.documentElement.lang = isEn ? 'en' : 'ko';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  /* Crisp 16x16 stroke glyphs (1.5px architectural line weight) */
  var ICONS = {
    report: [
      ['rect', { x: '2.5', y: '2', width: '11', height: '12', rx: '1.5' }],
      ['line', { x1: '5.5', y1: '10.5', x2: '5.5', y2: '8' }],
      ['line', { x1: '8', y1: '10.5', x2: '8', y2: '5.5' }],
      ['line', { x1: '10.5', y1: '10.5', x2: '10.5', y2: '7' }]
    ],
    plus: [
      ['line', { x1: '8', y1: '3', x2: '8', y2: '13' }],
      ['line', { x1: '3', y1: '8', x2: '13', y2: '8' }]
    ],
    folder: [
      ['path', { d: 'M2 4.5a1.5 1.5 0 0 1 1.5-1.5h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z' }]
    ],
    edit: [
      ['path', { d: 'M11.2 2.4a1.6 1.6 0 0 1 2.3 2.3L6 12.2l-3.1.8.8-3.1z' }],
      ['line', { x1: '9.8', y1: '3.8', x2: '12.1', y2: '6.1' }]
    ],
    key: [
      ['circle', { cx: '5.5', cy: '8', r: '2.8' }],
      ['path', { d: 'M8.3 8H14m-2.5 0v2.2m-2-2.2v1.6' }]
    ],
    sliders: [
      ['line', { x1: '2.5', y1: '4.5', x2: '13.5', y2: '4.5' }],
      ['circle', { cx: '6', cy: '4.5', r: '1.4', fill: 'currentColor' }],
      ['line', { x1: '2.5', y1: '8', x2: '13.5', y2: '8' }],
      ['circle', { cx: '10.5', cy: '8', r: '1.4', fill: 'currentColor' }],
      ['line', { x1: '2.5', y1: '11.5', x2: '13.5', y2: '11.5' }],
      ['circle', { cx: '7.5', cy: '11.5', r: '1.4', fill: 'currentColor' }]
    ],
    layers: [
      ['polygon', { points: '8,2.2 14,5.4 8,8.6 2,5.4' }],
      ['polyline', { points: '2.5,8.5 8,11.4 13.5,8.5' }],
      ['polyline', { points: '2.5,11.2 8,14 13.5,11.2' }]
    ],
    upload: [
      ['path', { d: 'M8 10.5V3.2' }],
      ['polyline', { points: '5,6 8,3 11,6' }],
      ['path', { d: 'M2.8 10.5v1.8A1.2 1.2 0 0 0 4 13.5h8a1.2 1.2 0 0 0 1.2-1.2v-1.8' }]
    ],
    search: [
      ['circle', { cx: '7.2', cy: '7.2', r: '4.4' }],
      ['line', { x1: '10.6', y1: '10.6', x2: '13.6', y2: '13.6' }]
    ],
    close: [
      ['line', { x1: '4', y1: '4', x2: '12', y2: '12' }],
      ['line', { x1: '12', y1: '4', x2: '4', y2: '12' }]
    ]
  };

  function createSvgIcon(name, size) {
    var spec = ICONS[name];
    if (!spec) return null;
    var svg = document.createElementNS(SVG_NS, 'svg');
    var px = String(size || 14);
    svg.setAttribute('class', 'apart-icon');
    svg.setAttribute('width', px);
    svg.setAttribute('height', px);
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < spec.length; i++) {
      var node = document.createElementNS(SVG_NS, spec[i][0]);
      var attrs = spec[i][1];
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          node.setAttribute(k, attrs[k]);
        }
      }
      svg.appendChild(node);
    }
    return svg;
  }

  /* Strip leading cartoon emoji sequences from static text without touching data */
  var LEADING_EMOJI_RE = /^[\s]*(?:[\u2139\u2600-\u27BF\u2B00-\u2BFF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDC00-\uDFFF])[\uFE0E\uFE0F\u200D]*(?:[\u2139\u2600-\u27BF\u2B00-\u2BFF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|\uD83E[\uDC00-\uDFFF])?[\uFE0E\uFE0F]*\s*/;

  function stripLeadingEmoji(str) {
    return String(str || '').replace(LEADING_EMOJI_RE, '').trim();
  }

  /* Replace direct non-empty text node(s) while preserving child elements (inputs, spans, smalls) */
  function setDirectText(el, nextText, mode) {
    if (!el) return;
    var nodes = [];
    for (var i = 0; i < el.childNodes.length; i++) {
      if (el.childNodes[i].nodeType === 3) {
        nodes.push(el.childNodes[i]);
      }
    }
    var target = null;
    if (mode === 'last') {
      for (var j = nodes.length - 1; j >= 0; j--) {
        if (nodes[j].nodeValue && nodes[j].nodeValue.trim()) {
          target = nodes[j];
          break;
        }
      }
    } else {
      for (var k = 0; k < nodes.length; k++) {
        if (nodes[k].nodeValue && nodes[k].nodeValue.trim()) {
          target = nodes[k];
          break;
        }
      }
    }
    if (target) {
      target.nodeValue = nextText;
    } else if (nodes.length > 0) {
      nodes[nodes.length - 1].nodeValue = nextText;
    } else {
      el.appendChild(document.createTextNode(nextText));
    }
  }

  function setButtonIconAndLabel(btn, iconName, labelText, titleText) {
    if (!btn) return;
    btn.textContent = '';
    var svg = createSvgIcon(iconName, 14);
    if (svg) btn.appendChild(svg);
    if (labelText) {
      var span = document.createElement('span');
      span.className = 'apart-btn-label';
      span.textContent = labelText;
      btn.appendChild(span);
    }
    if (titleText) {
      btn.title = titleText;
      btn.setAttribute('aria-label', titleText);
    }
  }

  function setCloseButtonIcon(btn, label) {
    if (!btn) return;
    btn.textContent = '';
    var svg = createSvgIcon('close', 14);
    if (svg) btn.appendChild(svg);
    if (label) {
      btn.setAttribute('aria-label', label);
      btn.title = label;
    }
  }

  /* ==================== 1. Header & Toolbar ==================== */
  function enhanceHeader() {
    var h1 = document.querySelector('header h1');
    if (h1) {
      for (var i = 0; i < h1.childNodes.length; i++) {
        var n = h1.childNodes[i];
        if (n.nodeType === 3 && n.nodeValue.trim()) {
          var cleaned = stripLeadingEmoji(n.nodeValue);
          n.nodeValue = cleaned ? cleaned + ' ' : '';
        }
      }
      var suffix = h1.querySelector('.project-suffix');
      if (suffix) {
        suffix.textContent = isEn ? 'Parcel Analysis' : '필지 분석';
      }
    }

    var landInfoBtn = document.getElementById('open-landinfo');
    if (landInfoBtn) {
      setButtonIconAndLabel(
        landInfoBtn,
        'report',
        isEn ? 'Land Info' : '토지정보',
        isEn ? 'Parcel & Forest Details' : '토지·산지 상세 정보'
      );
    }

    var mode2d = document.getElementById('mode-2d');
    var mode3d = document.getElementById('mode-3d');
    if (mode2d) {
      mode2d.title = isEn ? '2D Cadastral Map' : '2D 평면 지도';
      mode2d.setAttribute('aria-label', mode2d.title);
    }
    if (mode3d) {
      mode3d.title = isEn ? '3D Terrain View' : '3D 지형 뷰';
      mode3d.setAttribute('aria-label', mode3d.title);
    }

    var basemapToggle = document.querySelector('.basemap-toggle');
    if (basemapToggle) {
      basemapToggle.title = isEn ? 'Switch basemap' : '베이스 지도 전환';
    }

    var basemapMeta = {
      satellite: {
        ko: ['지번', 'VWorld 위성 + 지번 라벨'],
        en: ['Parcels', 'VWorld Satellite + Labels']
      },
      esri: {
        ko: ['위성', 'Esri World Imagery 위성사진'],
        en: ['Satellite', 'Esri World Imagery']
      },
      base: {
        ko: ['일반', 'VWorld 일반지도'],
        en: ['Map', 'VWorld Base Map']
      },
      terrain: {
        ko: ['지형', 'Esri World Topo (지형)'],
        en: ['Topo', 'Esri World Topo']
      },
      osm: {
        ko: ['도로', 'OpenStreetMap 도로 지도'],
        en: ['Roads', 'OpenStreetMap']
      }
    };

    document.querySelectorAll('.basemap-btn').forEach(function (btn) {
      var key = btn.dataset.basemap;
      var entry = basemapMeta[key];
      if (!entry) return;
      var pair = isEn ? entry.en : entry.ko;
      btn.textContent = pair[0];
      btn.title = pair[1];
      btn.setAttribute('aria-label', pair[1]);
    });

    var newProjBtn = document.getElementById('open-newproject');
    if (newProjBtn) {
      setButtonIconAndLabel(
        newProjBtn,
        'plus',
        isEn ? 'New' : '새 프로젝트',
        isEn ? 'Create New Project' : '새 프로젝트 만들기'
      );
    }

    /* Preserve #active-project-label span intact so projects.js updates it safely */
    var projBtn = document.getElementById('open-projects');
    if (projBtn) {
      var labelSpan = document.getElementById('active-project-label');
      if (labelSpan) {
        for (var j = projBtn.childNodes.length - 1; j >= 0; j--) {
          var child = projBtn.childNodes[j];
          if (child !== labelSpan) {
            projBtn.removeChild(child);
          }
        }
        var folderIcon = createSvgIcon('folder', 14);
        if (folderIcon) projBtn.insertBefore(folderIcon, labelSpan);
      }
      projBtn.title = isEn ? 'Manage Projects' : '프로젝트 관리';
      projBtn.setAttribute('aria-label', projBtn.title);
    }

    var editBtn = document.getElementById('open-editor');
    if (editBtn) {
      setButtonIconAndLabel(
        editBtn,
        'edit',
        isEn ? 'Edit' : '편집',
        isEn ? 'Edit Parcels' : '필지 편집'
      );
    }

    var resetKeyBtn = document.getElementById('reset-key');
    if (resetKeyBtn) {
      setButtonIconAndLabel(
        resetKeyBtn,
        'key',
        '',
        isEn ? 'Reset VWorld API Key' : 'API 키 재설정'
      );
    }

    /* Initial static placeholder only — never touch once dynamic loading starts */
    var progressText = document.getElementById('progress-text');
    if (isEn && progressText && progressText.textContent.trim() === '대기 중...') {
      progressText.textContent = 'Ready...';
    }
  }

  /* ==================== 2. Floating Controls & Mobile Tools ==================== */
  function enhanceFloatingAndMobileControls() {
    var fab = document.getElementById('mobile-sidebar-fab');
    if (fab) {
      var fabIcon = fab.querySelector('.mobile-fab-icon');
      if (fabIcon) {
        fabIcon.textContent = '';
        var slidersSvg = createSvgIcon('sliders', 15);
        if (slidersSvg) fabIcon.appendChild(slidersSvg);
      }
      var fabLabel = fab.querySelector('.mobile-fab-label');
      if (fabLabel) {
        fabLabel.textContent = isEn ? 'Filters' : '필터';
      }
      fab.title = isEn ? 'Filters & Layers' : '필터·레이어';
      fab.setAttribute('aria-label', isEn ? 'Toggle Filters & Layers' : '필터·레이어 토글');
    }

    setCloseButtonIcon(
      document.getElementById('mobile-sidebar-close'),
      isEn ? 'Close panel' : '닫기'
    );

    var mobileToolsMap = {
      'open-newproject': { icon: 'plus', ko: '새 프로젝트', en: 'New Project' },
      'open-editor':     { icon: 'edit', ko: '필지 편집', en: 'Edit Parcels' },
      'open-projects':   { icon: 'folder', ko: '프로젝트', en: 'Projects' },
      'reset-key':       { icon: 'key', ko: '키 재설정', en: 'Reset Key' }
    };

    document.querySelectorAll('.mobile-tool-btn[data-proxy]').forEach(function (btn) {
      var cfg = mobileToolsMap[btn.dataset.proxy];
      if (!cfg) return;
      var iconEl = btn.querySelector('.mobile-tool-icon');
      if (iconEl) {
        iconEl.textContent = '';
        var svg = createSvgIcon(cfg.icon, 14);
        if (svg) iconEl.appendChild(svg);
      }
      var labelEl = btn.querySelector('.mobile-tool-label');
      if (labelEl) {
        labelEl.textContent = isEn ? cfg.en : cfg.ko;
      }
    });

    /* Legend toggle & panel */
    var legendToggle = document.getElementById('legend-toggle');
    if (legendToggle) {
      var legendLbl = legendToggle.querySelector('.legend-toggle-label');
      for (var i = legendToggle.childNodes.length - 1; i >= 0; i--) {
        if (legendToggle.childNodes[i] !== legendLbl) {
          legendToggle.removeChild(legendToggle.childNodes[i]);
        }
      }
      var layersSvg = createSvgIcon('layers', 14);
      if (layersSvg) {
        if (legendLbl) legendToggle.insertBefore(layersSvg, legendLbl);
        else legendToggle.appendChild(layersSvg);
      }
      if (legendLbl) legendLbl.textContent = isEn ? 'Legend' : '범례';
      legendToggle.title = isEn ? 'Parcel Legend' : '지목 범례';
      legendToggle.setAttribute('aria-label', isEn ? 'Toggle parcel legend' : '지목 범례 표시/숨김');
    }

    setCloseButtonIcon(
      document.getElementById('legend-close'),
      isEn ? 'Close legend' : '범례 닫기'
    );

    if (isEn) {
      var legendMap = {
        '전': 'Field',
        '답': 'Paddy',
        '임': 'Woodland',
        '임야': 'Forest',
        '대': 'Building Lot',
        '도로': 'Road',
        '구거': 'Ditch',
        '하천·제방·유지': 'River / Pond',
        '국공유지': 'Public Land',
        '군유지': 'County Land'
      };
      document.querySelectorAll('#legend .legend-item').forEach(function (item) {
        for (var k = item.childNodes.length - 1; k >= 0; k--) {
          var node = item.childNodes[k];
          if (node.nodeType === 3) {
            var raw = node.nodeValue.trim();
            if (legendMap[raw]) {
              node.nodeValue = ' ' + legendMap[raw];
            }
            break;
          }
        }
      });
    }
  }

  /* ==================== 3. Sidebar & GIS Overlays ==================== */
  function localizeFilterCheckboxes() {
    if (!isEn) return;
    var catEn = {
      '전': 'Field',
      '답': 'Paddy',
      '임': 'Woodland',
      '임야': 'Forest',
      '대': 'Lot',
      '대지': 'Lot',
      '도로': 'Road',
      '구거': 'Ditch',
      '하천': 'River',
      '유지': 'Pond',
      '유원지': 'Resort',
      '잡': 'Misc',
      '기타': 'Other'
    };
    document.querySelectorAll('#filter-categories label').forEach(function (lbl) {
      var inp = lbl.querySelector('input');
      if (!inp) return;
      var translated = catEn[inp.value];
      if (!translated) return;
      setDirectText(lbl, ' ' + translated + ' (' + inp.value + ')', 'last');
    });
  }

  function enhanceSidebar() {
    /* GIS Tab Buttons — clean typography without cartoon emojis */
    var tabMeta = {
      site:       { ko: ['대상', '대상부지 + 인접부지'], en: ['Site', 'Target & Adjacent Parcels'] },
      landuse:    { ko: ['용도', '토지용도·지구·계획시설'], en: ['Zoning', 'Land Use & Urban Plans'] },
      terrain:    { ko: ['환경', '경사·생태·환경평가'], en: ['Env', 'Slope & Ecology'] },
      regulation: { ko: ['규제', '개발제한·군사·문화재·수자원'], en: ['Rules', 'Protection Zones'] },
      transport:  { ko: ['교통', '도로·철도'], en: ['Transit', 'Road & Rail Network'] },
      forest:     { ko: ['산림', '산림청·임업진흥원 임상·토양·산지구분'], en: ['Forest', 'Forest Stand, Soil & Class'] }
    };

    document.querySelectorAll('.tab-bar .tab-button').forEach(function (btn) {
      var cfg = tabMeta[btn.dataset.tab];
      if (!cfg) return;
      var pair = isEn ? cfg.en : cfg.ko;
      btn.textContent = pair[0];
      btn.title = pair[1];
    });

    /* Clean emoji from #tab-site hint and #tab-forest links (both ko and en) */
    var siteHint = document.querySelector('#tab-site .hint');
    if (siteHint) {
      if (isEn) {
        siteHint.textContent = 'Queries +300m buffer around target parcels. Adjust color and fill opacity on the right.';
      } else {
        siteHint.textContent = siteHint.textContent.replace(/🎨\s*\/?/g, '색상/');
      }
    }

    var poiInput = document.getElementById('toggle-mountain-poi');
    if (poiInput && poiInput.parentElement) {
      var poiLabel = poiInput.parentElement;
      if (isEn) {
        for (var p = 0; p < poiLabel.childNodes.length; p++) {
          if (poiLabel.childNodes[p].nodeType === 3 && poiLabel.childNodes[p].nodeValue.trim()) {
            poiLabel.childNodes[p].nodeValue = ' Trail & Mountain POI ';
            break;
          }
        }
        var poiSmall = poiLabel.querySelector('small');
        if (poiSmall) poiSmall.textContent = '(KFS POI)';
      } else {
        for (var pk = 0; pk < poiLabel.childNodes.length; pk++) {
          if (poiLabel.childNodes[pk].nodeType === 3 && poiLabel.childNodes[pk].nodeValue.trim()) {
            poiLabel.childNodes[pk].nodeValue = ' ' + stripLeadingEmoji(poiLabel.childNodes[pk].nodeValue) + ' ';
            break;
          }
        }
      }
    }

    var forestExtHeading = document.querySelector('.forest-ext-links > strong');
    if (forestExtHeading) {
      forestExtHeading.textContent = isEn
        ? 'Official Portals'
        : stripLeadingEmoji(forestExtHeading.textContent);
    }

    var forestLinksEn = [
      ['KOFPI Dadreem', '(Parcel slope, stand, soil & landslide)'],
      ['FGIS Forest Spatial Info', '(Forest stand & forest roads)'],
      ['Forestland Info System', '(Conservation & permit classification)']
    ];
    document.querySelectorAll('.forest-ext-links .ext-link').forEach(function (a, idx) {
      var small = a.querySelector('small');
      if (isEn && forestLinksEn[idx]) {
        setDirectText(a, forestLinksEn[idx][0] + ' ', 'first');
        if (small) small.textContent = forestLinksEn[idx][1];
      } else {
        for (var i = 0; i < a.childNodes.length; i++) {
          if (a.childNodes[i].nodeType === 3 && a.childNodes[i].nodeValue.trim()) {
            a.childNodes[i].nodeValue = stripLeadingEmoji(a.childNodes[i].nodeValue) + ' ';
            break;
          }
        }
      }
    });

    if (!isEn) return;

    /* English localization for sidebar headings, controls, and overlay labels */
    var sectionH3 = document.querySelector('.sidebar-section > h3');
    if (sectionH3) sectionH3.textContent = 'Filters & Layers';

    var groupTitleMap = {
      '지목': 'Land Category',
      '소유자': 'Owner',
      '필지 목록': 'Parcels',
      'GIS 오버레이': 'GIS Overlays',
      '3D 전용': '3D Controls',
      '가상건물 (시뮬레이션)': 'Massing Simulation',
      '필지 스타일': 'Parcel Style'
    };

    document.querySelectorAll('.filter-group > strong').forEach(function (strong) {
      for (var i = 0; i < strong.childNodes.length; i++) {
        var node = strong.childNodes[i];
        if (node.nodeType === 3 && node.nodeValue.trim()) {
          var key = node.nodeValue.trim();
          if (groupTitleMap[key]) {
            node.nodeValue = strong.children.length ? groupTitleMap[key] + ' ' : groupTitleMap[key];
          }
          break;
        }
      }
    });

    localizeFilterCheckboxes();

    var cadEl = document.getElementById('toggle-cadastral');
    if (cadEl && cadEl.parentElement) setDirectText(cadEl.parentElement, ' Cadastral Overlay', 'last');

    var lblEl = document.getElementById('toggle-labels');
    if (lblEl && lblEl.parentElement) setDirectText(lblEl.parentElement, ' Lot Labels', 'last');

    if (cadEl && cadEl.closest('.filter-group')) {
      var cadHint = cadEl.closest('.filter-group').querySelector('.hint');
      if (cadHint) cadHint.textContent = 'Switch basemaps from the top bar.';
    }

    var adjMap = {
      road: 'Road',
      ditch: 'Ditch',
      river: 'River / Pond',
      public: 'Public Land',
      military: 'County Land'
    };
    document.querySelectorAll('#tab-site .adj-layer-row').forEach(function (row) {
      var cb = row.querySelector('.layer-toggle');
      var lbl = row.querySelector('label');
      if (cb && lbl && adjMap[cb.value]) {
        for (var i = 0; i < lbl.childNodes.length; i++) {
          if (lbl.childNodes[i].nodeType === 3 && lbl.childNodes[i].nodeValue.trim()) {
            lbl.childNodes[i].nodeValue = ' ' + adjMap[cb.value] + ' ';
            break;
          }
        }
      }
      var col = row.querySelector('.adj-color');
      var rng = row.querySelector('.adj-alpha');
      if (col) col.title = 'Color';
      if (rng) rng.title = 'Fill Opacity';
    });

    var wmsMap = {
      uq161: 'Zoning District',
      uq162: 'Overlay District',
      uq163: 'Urban Plan Facilities',
      landuse: 'Current Land Use',
      slope: 'Slope',
      eco: 'Ecology Map',
      kemp: 'Env. Assessment',
      ud801: 'Greenbelt (GB)',
      waprl: 'Water Protection',
      wkmstrm: 'Riparian Zone',
      asetl: 'Military Protection',
      ascult: 'Heritage Protection',
      'road-net': 'Road Network',
      'rail-net': 'Rail Network',
      'forest-stand': 'Forest Stand',
      'forest-soil': 'Forest Soil',
      'forest-class': 'Forest Class',
      landslide: 'Landslide Risk',
      'eco-nature': 'Nature Conservation'
    };
    document.querySelectorAll('.wms-toggle').forEach(function (cb) {
      var lbl = cb.parentElement;
      if (!lbl || !wmsMap[cb.value]) return;
      for (var i = 0; i < lbl.childNodes.length; i++) {
        if (lbl.childNodes[i].nodeType === 3 && lbl.childNodes[i].nodeValue.trim()) {
          lbl.childNodes[i].nodeValue = ' ' + wmsMap[cb.value] + ' ';
          break;
        }
      }
    });

    var luHint = document.querySelector('#tab-landuse .hint');
    if (luHint) luHint.textContent = 'VWorld WMS · best viewed at zoom 14+.';
    var trHint = document.querySelector('#tab-terrain .hint');
    if (trHint) trHint.textContent = 'Some β layers may return empty tiles depending on upstream servers.';
    var foHint = document.querySelector('#tab-forest .forest-ext-links .hint');
    if (foHint) foHint.textContent = 'If β layers do not respond in VWorld, check the portals above.';

    /* 3D Controls */
    var g3d = document.getElementById('toggle-google-3d');
    if (g3d && g3d.parentElement) setDirectText(g3d.parentElement, ' Google Photorealistic 3D', 'last');
    var osm3d = document.getElementById('toggle-osm-buildings');
    if (osm3d && osm3d.parentElement) setDirectText(osm3d.parentElement, ' OSM 3D Buildings (Global)', 'last');
    var vw3d = document.getElementById('toggle-vworld-3d');
    if (vw3d && vw3d.parentElement) setDirectText(vw3d.parentElement, ' VWorld Buildings (KR)', 'last');

    var flyAddr = document.getElementById('fly-address');
    if (flyAddr) flyAddr.placeholder = 'Address or city (e.g. Gangnam / Tokyo)';
    var flyBtn = document.getElementById('fly-btn');
    if (flyBtn) flyBtn.textContent = 'Go';
    var latLbl = document.querySelector('label[for="fly-lat"]');
    if (latLbl) latLbl.textContent = 'Lat';
    var lngLbl = document.querySelector('label[for="fly-lng"]');
    if (lngLbl) lngLbl.textContent = 'Lng';
    var flyLat = document.getElementById('fly-lat');
    if (flyLat) flyLat.placeholder = '37.5665';
    var flyLng = document.getElementById('fly-lng');
    if (flyLng) flyLng.placeholder = '126.978';
    var flyLatLngBtn = document.getElementById('fly-latlng-btn');
    if (flyLatLngBtn) flyLatLngBtn.textContent = 'Go';

    /* Virtual Building */
    var vbGroup = document.getElementById('group-virtual-building');
    if (vbGroup) {
      var vbLabels = vbGroup.querySelectorAll('label');
      var vbMap = { '층수': 'Floors', '층고(m)': 'Floor H', '투명도': 'Opacity' };
      vbLabels.forEach(function (l) {
        var t = l.textContent.trim();
        if (vbMap[t]) l.textContent = vbMap[t];
      });
    }
    var vbName = document.getElementById('vb-name');
    if (vbName) vbName.placeholder = 'Building name';
    var vbDraw = document.getElementById('vb-draw');
    if (vbDraw && vbDraw.textContent.trim() === '건물그리기') vbDraw.textContent = 'Draw Mass';
    var vbSave = document.getElementById('vb-save');
    if (vbSave) vbSave.textContent = 'Save';
    var vbClear = document.getElementById('vb-clear');
    if (vbClear) vbClear.textContent = 'Clear';

    /* Parcel Style */
    var styleHeightVal = document.getElementById('style-height-val');
    if (styleHeightVal && styleHeightVal.parentElement) {
      setDirectText(styleHeightVal.parentElement, 'Height ', 'first');
    }
    var styleAlphaVal = document.getElementById('style-alpha-val');
    if (styleAlphaVal && styleAlphaVal.parentElement) {
      setDirectText(styleAlphaVal.parentElement, 'Opacity ', 'first');
    }
    var styleOutlineVal = document.getElementById('style-outline-width-val');
    if (styleOutlineVal && styleOutlineVal.parentElement) {
      setDirectText(styleOutlineVal.parentElement, 'Outline ', 'first');
    }
    var styleFill = document.getElementById('style-fill');
    if (styleFill && styleFill.parentElement) setDirectText(styleFill.parentElement, ' Fill Polygons', 'last');
    var styleOutline = document.getElementById('style-outline');
    if (styleOutline && styleOutline.parentElement) setDirectText(styleOutline.parentElement, ' Show Outline', 'last');
    var styleUniform = document.getElementById('style-uniform');
    if (styleUniform && styleUniform.parentElement) {
      var uLbl = styleUniform.parentElement;
      for (var u = 0; u < uLbl.childNodes.length; u++) {
        if (uLbl.childNodes[u].nodeType === 3 && uLbl.childNodes[u].nodeValue.trim()) {
          uLbl.childNodes[u].nodeValue = ' Uniform Color ';
          break;
        }
      }
      var uSmall = uLbl.querySelector('small');
      if (uSmall) uSmall.textContent = '(Target only)';
    }

    var colorNames = { '전': 'Field', '답': 'Paddy', '임': 'Woodland', '임야': 'Forest', '대': 'Lot' };
    document.querySelectorAll('.style-color-row > span').forEach(function (sp) {
      var k = sp.textContent.trim();
      if (colorNames[k]) sp.textContent = colorNames[k];
    });
  }

  /* ==================== 4. Modals ==================== */
  function enhanceModals() {
    /* Close buttons */
    ['landinfo-close', 'projects-close', 'newproject-close', 'editor-close'].forEach(function (id) {
      setCloseButtonIcon(document.getElementById(id), isEn ? 'Close' : '닫기');
    });

    /* Land Info Modal heading */
    var liTitle = document.querySelector('#landinfo-modal .editor-header h2');
    if (liTitle) {
      liTitle.textContent = isEn ? 'Land & Forest Details' : '토지 상세 정보';
    }

    /* New Project Modal heading, dropzone icon, hint */
    var npTitle = document.querySelector('#newproject-modal .editor-header h2');
    if (npTitle) {
      npTitle.textContent = isEn ? 'New Project' : '새 프로젝트 만들기';
    }
    var dzIcon = document.querySelector('#np-dropzone .np-dz-icon');
    if (dzIcon) {
      dzIcon.textContent = '';
      var upSvg = createSvgIcon('upload', 26);
      if (upSvg) dzIcon.appendChild(upSvg);
    }

    /* Strip cartoon emojis from static modal hints */
    var projHint = document.querySelector('#projects-modal .hint');
    if (projHint) {
      if (isEn) {
        projHint.textContent = 'Load switches the active project (reloads map). Overwrite saves current settings to that project.';
      } else {
        projHint.querySelectorAll('strong').forEach(function (s) {
          s.textContent = stripLeadingEmoji(s.textContent);
        });
      }
    }

    var npHint = document.querySelector('#newproject-modal .hint');
    if (npHint) {
      if (isEn) {
        npHint.textContent = 'Automatically extracts lot numbers from files (images use AI vision, ~1–3 min). Use Auto-Fill All in Editor afterward.';
      } else {
        npHint.querySelectorAll('strong').forEach(function (s) {
          s.textContent = stripLeadingEmoji(s.textContent);
        });
      }
    }

    /* Editor action buttons (replace emoji with SVG) */
    var edFileBtn = document.getElementById('editor-file-import');
    if (edFileBtn && !edFileBtn.disabled) {
      setButtonIconAndLabel(
        edFileBtn,
        'upload',
        isEn ? 'Import File' : '파일에서 가져오기',
        isEn ? 'Extract lot numbers from image, PDF, Excel, or CSV' : '이미지·PDF·엑셀/CSV 에서 지번 자동 추출'
      );
    }
    var edAutoBtn = document.getElementById('editor-autofill-all');
    if (edAutoBtn && !edAutoBtn.disabled) {
      setButtonIconAndLabel(
        edAutoBtn,
        'search',
        isEn ? 'Auto-Fill All' : '전체 자동',
        isEn ? 'Auto-fill land category and area via VWorld' : '모든 행의 지목·면적을 VWorld 에서 일괄 조회'
      );
    }

    if (!isEn) return;

    /* Projects Modal (EN) */
    var projTitle = document.querySelector('#projects-modal .editor-header h2');
    if (projTitle) projTitle.textContent = 'Projects';
    var projInput = document.getElementById('projects-new-name');
    if (projInput) projInput.placeholder = 'Project name to save current view';
    var projSave = document.getElementById('projects-save-new');
    if (projSave) projSave.textContent = 'Save Current as New';
    var projImport = document.getElementById('projects-import');
    if (projImport) projImport.textContent = 'Import JSON';

    /* New Project Modal (EN) */
    var npNameLbl = document.querySelector('label[for="np-name"]');
    if (npNameLbl) setDirectText(npNameLbl, 'Project Name ', 'first');
    var npNameIn = document.getElementById('np-name');
    if (npNameIn) npNameIn.placeholder = 'e.g. Sanggyo-ri Parcel Site';
    var npPrefixLbl = document.querySelector('label[for="np-prefix"]');
    if (npPrefixLbl) npPrefixLbl.textContent = 'Address Prefix';
    var npPrefixIn = document.getElementById('np-prefix');
    if (npPrefixIn) npPrefixIn.placeholder = 'e.g. Yeoju-si Bungnae-myeon';
    var npOptLbl = document.querySelectorAll('#newproject-modal .np-label')[2];
    if (npOptLbl) {
      setDirectText(npOptLbl, 'Import Parcel Data ', 'first');
      var optSpan = npOptLbl.querySelector('.np-optional');
      if (optSpan) optSpan.textContent = '(Optional)';
    }
    var npPick = document.getElementById('np-pick');
    if (npPick) npPick.textContent = 'Choose File';
    var npDzText = document.querySelector('#np-dropzone .np-dz-text');
    if (npDzText && npPick) {
      var strongDz = npDzText.querySelector('strong');
      if (strongDz) strongDz.textContent = 'Drop parcel image, PDF, Excel, or CSV';
      for (var d = 0; d < npDzText.childNodes.length; d++) {
        if (npDzText.childNodes[d].nodeType === 3 && npDzText.childNodes[d].nodeValue.trim()) {
          npDzText.childNodes[d].nodeValue = ' or ';
          break;
        }
      }
    }
    var npBlank = document.getElementById('np-create-blank');
    if (npBlank) npBlank.textContent = 'Start Blank';
    var npCreate = document.getElementById('np-create');
    if (npCreate && npCreate.textContent.trim() === '만들기') npCreate.textContent = 'Create';

    /* Editor Modal (EN) */
    var edTitle = document.querySelector('#editor-modal .editor-header h2');
    if (edTitle) edTitle.textContent = 'Parcel Editor';
    var edPrefixLbl = document.querySelector('.editor-prefix-row label');
    if (edPrefixLbl) edPrefixLbl.textContent = 'Address Prefix';
    var edPrefixIn = document.getElementById('editor-prefix');
    if (edPrefixIn) edPrefixIn.placeholder = 'Common address prefix for VWorld geocoding';
    var edPrefixHint = document.querySelector('.editor-prefix-row .hint');
    if (edPrefixHint) edPrefixHint.textContent = 'Shared prefix prepended to each area/lot for VWorld lookup';

    var thLabels = ['No', 'Area', 'Lot', 'Category', 'Area (㎡)', 'Pyeong', 'Land Price', 'Zoning', 'Land Use', 'Owner', 'Memo', ''];
    document.querySelectorAll('.editor-table thead th').forEach(function (th, i) {
      if (i < thLabels.length) th.textContent = thLabels[i];
    });

    var edAdd = document.getElementById('editor-add-row');
    if (edAdd) edAdd.textContent = '+ Add Row';
    var edImp = document.getElementById('editor-import');
    if (edImp) edImp.textContent = 'Import JSON';
    var edExp = document.getElementById('editor-export');
    if (edExp) edExp.textContent = 'Export JSON';
    var edReset = document.getElementById('editor-reset');
    if (edReset) edReset.textContent = 'Reset Default';
    var edCancel = document.getElementById('editor-cancel');
    if (edCancel) edCancel.textContent = 'Cancel';
    var edSave = document.getElementById('editor-save');
    if (edSave) edSave.textContent = 'Save & Reload';

    /* Key Modal (EN) */
    var keyTitle = document.querySelector('#key-modal h2');
    if (keyTitle) keyTitle.textContent = 'VWorld API Key Required';
    var keyInput = document.getElementById('key-input');
    if (keyInput) keyInput.placeholder = 'Paste VWorld API key';
    var keySave = document.getElementById('key-save');
    if (keySave) keySave.textContent = 'Save';
    var keyHint = document.querySelector('#key-modal .hint');
    if (keyHint) keyHint.textContent = 'Stored locally in browser localStorage only.';
  }

  /* ==================== 5. Gentle Emoji Cleanup for Dynamic LandInfo Headings ==================== */
  function attachLandInfoCleaner() {
    var body = document.getElementById('landinfo-body');
    if (!body || body.dataset.apartObserver) return;
    body.dataset.apartObserver = '1';

    var busy = false;
    var cleanHeadings = function () {
      if (busy) return;
      busy = true;
      try {
        body.querySelectorAll('.linfo-section-head h3, .linfo-subsection h4, .linfo-ext-card strong, .linfo-notice strong, .linfo-hint b').forEach(function (el) {
          var next = stripLeadingEmoji(el.textContent);
          if (next && next !== el.textContent) {
            el.textContent = next;
          }
        });
      } finally {
        busy = false;
      }
    };

    var observer = new MutationObserver(cleanHeadings);
    observer.observe(body, { childList: true });
    cleanHeadings();
  }

  /* ==================== 6. Drawer Accessibility & Viewport Sync ==================== */
  function attachResponsiveSync() {
    var sidebar = document.getElementById('sidebar');
    var fab = document.getElementById('mobile-sidebar-fab');
    var backdrop = document.getElementById('mobile-sidebar-backdrop');

    if (sidebar && fab && !sidebar.dataset.apartSync) {
      sidebar.dataset.apartSync = '1';
      var syncAria = function () {
        fab.setAttribute('aria-expanded', sidebar.classList.contains('open') ? 'true' : 'false');
      };
      syncAria();
      var attrObserver = new MutationObserver(syncAria);
      attrObserver.observe(sidebar, { attributes: true, attributeFilter: ['class'] });
    }

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      if (window.innerWidth > 768 && sidebar && sidebar.classList.contains('open')) {
        sidebar.classList.remove('open');
        if (backdrop) backdrop.classList.remove('open');
        if (fab) fab.classList.remove('hidden');
      }
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (window.LeafletMap && typeof window.LeafletMap.invalidateSize === 'function') {
          window.LeafletMap.invalidateSize(false);
        }
      }, 160);
    });
  }

  /* ==================== 7. Bootstrap ==================== */
  function applyApartTheme() {
    if (document.documentElement.dataset.apartApplied === '1') return;
    document.documentElement.dataset.apartApplied = '1';

    enhanceHeader();
    enhanceFloatingAndMobileControls();
    enhanceSidebar();
    enhanceModals();
    attachLandInfoCleaner();
    attachResponsiveSync();

    /* Follow-up tick after app.js DOMContentLoaded finishes building dynamic filters & Leaflet */
    setTimeout(function () {
      localizeFilterCheckboxes();
      if (window.LeafletMap && typeof window.LeafletMap.invalidateSize === 'function') {
        window.LeafletMap.invalidateSize(false);
      }
    }, 0);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyApartTheme);
  } else {
    applyApartTheme();
  }
})();
