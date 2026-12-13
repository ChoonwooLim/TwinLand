// The project, parcel selection and drawings belong to Apart. No access to TwinLand project storage.
(() => {
  'use strict'
  const origin = 'https://apart.twinverse.org'
  const url = origin + '/api/site-map/hanam'
  const $ = s => document.querySelector(s)
  const en = document.documentElement.lang === 'en'
  const t = (ko, english) => en ? english : ko
  const fmt = n => n.toLocaleString(en ? 'en-US' : 'ko-KR', {maximumFractionDigits:1}) + ' m²'
  const number = n => t(n + '필지', n + (n === 1 ? ' parcel' : ' parcels'))
  const text = (tag, s) => Object.assign(document.createElement(tag), {textContent:s})
  const feature = (geometry, kind, extra = {}) => ({type:'Feature',geometry,properties:{kind,...extra}})
  const fc = features => ({type:'FeatureCollection',features})
  const multi = coordinates => ({type:'MultiPolygon',coordinates})
  const polys = g => g.type === 'Polygon' ? [g.coordinates] : g.coordinates
  const ll = point => [point[1],point[0]]
  const map = window.LeafletMap = L.map('map', {zoomControl:false, minZoom:7, maxZoom:21, zoomSnap:0.25, zoomDelta:1})
  L.control.zoom({position:'topright'}).addTo(map)
  map.attributionControl.setPrefix('<a href="https://leafletjs.com/" target="_blank" rel="noopener">Leaflet</a>')
  const lines = L.layerGroup().addTo(map), markers = L.layerGroup().addTo(map)
  const panel = window.HanamLotPanel, globe = window.HanamGlobe
  const clip = window.polygonClipping
  let site, bases, baselots, current, active = 'notice', mode = 'union', scope = 'inside'
  let merged, mapBounds, statusTimer, is3D = false, serial = 0, ticket = 0
  const sets = new Map()
  let chosen = new Set(), lots = [], memo = '', selectedArea = 0
  const source = () => active === 'notice' ? t('하남시 고시도','Hanam notice') : t('브이월드 연속지적도','VWorld parcels')
  const inside = () => scope === 'inside'
  const geom = lot => inside() && lot.clip ? lot.clip : lot.geometry
  const measure = lot => inside() ? lot.inside : lot.area
  const press = (btn,on) => {
    btn.classList.toggle('active',on)
    btn.setAttribute('aria-pressed', String(on))
  }
  function notice(s,sticky=false) {
    clearTimeout(statusTimer)
    const el = $('#map-status')
    el.textContent = s
    el.hidden = !s
    if (s && !sticky) statusTimer = setTimeout(() => notice(''),5200)
  }
  // Local tangent-plane determinant at the centre of the site in EPSG:5186.
  // This measures the overlay, never a registered title area.
  function ringArea(r) {
    const [x,y] = r[0]
    let sum = 0
    for (let i=1; i<r.length; i++) {
      const [a,b] = r[i-1], [c,d] = r[i]
      sum += (a-x)*(d-y) - (b-y)*(c-x)
    }
    return Math.abs(sum)*9808001261.08/2
  }
  function area(g) {
    return polys(g).reduce((a,p) => a+p.reduce((b,r,i) => b+(i?-1:1)*ringArea(r),0),0)
  }
  // Shared edges can differ by millimetres in the geographic coordinates served by VWorld.
  // Ignore only sub-centimetre seams for display. Preserve source polygons and real interior holes.
  function union(items) {
    if (!items.length) return multi([])
    const output = clip.union(...items.map(lot=>geom(lot).coordinates))
    return multi(output.map(poly=>poly.filter((ring,i)=>{
      if (!i) return true
      let length = 0
      for (let j=1;j<ring.length;j++) {
        length += Math.hypot((ring[j][0]-ring[j-1][0])*88370,(ring[j][1]-ring[j-1][1])*110990)
      }
      return ringArea(ring)*2 > length*.01
    })))
  }
  // An interior point on the widest of several cross-sections, including concave road lots.
  function anchor(g) {
    let width=0, point
    for (const poly of polys(g)) {
      const ys = poly[0].map(p=>p[1]), low=Math.min(...ys), dy=Math.max(...ys)-low
      for(const h of [.5,.33,.67,.1,.9]) {
        const y=low+dy*h, xs=[]
        for(const ring of poly) for (let j=1;j<ring.length;j++) {
          const [x0,y0]=ring[j-1],[x1,y1]=ring[j]
          if ((y0>y)!==(y1>y)) xs.push(x0+(x1-x0)*(y-y0)/(y1-y0))
        }
        xs.sort((a,b)=>a-b)
        for(let j=1;j<xs.length;j+=2) if(xs[j]-xs[j-1]>width) {
          width=xs[j]-xs[j-1]
          point=[(xs[j]+xs[j-1])/2,y]
        }
      }
    }
    return point || polys(g)[0][0][0]
  }
  const centre = l => ll(inside()?l.inPoint:l.point)
  const landUse = {도:['도로','Road'],임:['임야','Forest'],대:['대','Building lot'],전:['전','Field'],답:['답','Paddy'],잡:['잡종지','Misc.'],목:['목장용지','Pasture'],종:['종교용지','Religious'],창:['창고용지','Warehouse']}
  const use = l => landUse[l.category]?.[+en] || l.category
  const part = l => l.partial ? t('일부 걸침','Partial') : t('계획선 안','Inside')
  const from = l => l.page ? t('고시도 '+l.page+'쪽','Sheet '+l.page) : 'VWorld'
  const locate = label => lots.find(l=>l.label===label)
  async function fetchData(path) {
    const response = await fetch(url+path, {credentials:'omit',signal:AbortSignal.timeout(20000)})
    if (!response.ok) throw new Error('Map data unavailable')
    return response.json()
  }
  async function switchSource(name) {
    const req = ++ticket
    notice('')
    $('#vworld').removeAttribute('aria-busy')
    if (name==='vworld' && (!current || Date.now()-current.time>900000)) {
      $('#vworld').setAttribute('aria-busy','true')
      notice(t('브이월드 연속지적도를 대조하고 있습니다.','Checking VWorld parcels…'),true)
      try {
        const {features,asOf}=await fetchData('/vworld')
        if (req!==ticket) return
        const records = new Map(features.map(f=>[f.properties.label,f]))
        const list = site.liveLabels.map(label=>{
          const row=records.get(label), geometry=row.geometry
          const cut=multi(clip.intersection(geometry.coordinates,site.boundary.coordinates))
          if (!cut.coordinates.length) throw new Error('Review boundary')
          return {label,geometry,category:row.properties.category,point:anchor(geometry),inPoint:anchor(cut),
            area:area(geometry),clip:cut,inside:area(cut),partial:site.livePartial.includes(label)}
        })
        current={time:Date.now(),asOf,list}
      } catch {
        if(req===ticket) notice(t('브이월드 대조를 완료하지 못했습니다. 현재 지도를 유지합니다. 잠시 후 다시 시도해 주세요.','VWorld comparison unavailable. Keeping the current layer. Try again later.'))
        return
      } finally {
        if(req===ticket) $('#vworld').removeAttribute('aria-busy')
      }
    }
    if(req!==ticket) return
    notice('')
    active=name
    if(active==='notice' && tableColors[theme.value])theme.value=''
    lots=name==='notice'?baselots:current.list
    chosen=sets.get(name) || new Set(lots.map(l=>l.label))
    document.querySelectorAll('[data-source]').forEach(b=>press(b,b.dataset.source===active))
    draw()
  }
  // Public, dated land information. No title holders or private project notes.
  let info, planning, planFeatures, themeSeq=0, lastSent=''
  const theme=$('#land-theme')
  const keybox=$('#planning-legend')
  const colors = {
    '제1종일반주거지역':'#efbf64','제2종일반주거지역':'#f08c4c','자연녹지지역':'#53ad79','도시지역기타':'#7888ad',
    '토지거래계약에관한허가구역':'#cc805f','지구단위계획구역':'#5bb5ab','공공시설용지':'#977ab6',
    '도로':'#f9da75','변경 전':'#ef9160','폐지':'#df3650','노외주차장':'#86d8e8','도시철도':'#ba9ddd','경관녹지':'#82bc73','어린이공원':'#4cac77','기타공원시설':'#97c96c','건물':'#e2b998'
  }
  const tableColors={
    price:[['50만원 미만','#79baa5'],['50만~100만원 미만','#abd596'],['100만~200만원 미만','#ffda80'],['200만~300만원 미만','#ee9556'],['300만원 이상','#b14b48']],
    belt:[['저촉','#db6549'],['접함','#f1bf59'],['포함','#9d4370'],['기록 없음','#ccccbc']],
    school:[['절대보호구역','#dc785d'],['상대보호구역','#f5c14c'],['기록 없음','#c2cfcb']]
  }
  function themeClass(r) {
    if (!r || !r.current) return ['현행 지번 미대조','#a5a5a5']
    if (theme.value==='price') {
      if(r.year!==2026 || r.month!==1 || !r.price) return ['가격 미확인','#adaba4']
      return tableColors.price[[500000,1000000,2000000,3000000,Infinity].findIndex(n=>r.price<n)]
    }
    if (theme.value==='school') return tableColors.school.find(([name])=>r.plans.some(p=>p.name===name)) || tableColors.school[2]
    return tableColors.belt.find(([kind])=>r.plans.some(p=>p.name==='개발제한구역'&&p.relation===kind)) || tableColors.belt[3]
  }
  function send(type,props) {
    if(parent!==window) parent.postMessage({source:'twinland-map', type, site:'hanam', ...props},origin)
  }
  function details(r) {
    if (window.parent===window) window.open(r.eum,'_blank','noopener')
    else send('detail',{label:r.label})
  }
  function priceText(r) {
    return r.price ? r.year+'.'+String(r.month).padStart(2,'0')+' · '+r.price.toLocaleString('ko-KR')+t('원/㎡',' KRW/m²') : t('가격 미확인','No price')
  }
  function showData(lot,box) {
    const r=info?.get(lot.label)
    if(!r)return
    const infoBox=text('div','')
    infoBox.className='lot-data'
    infoBox.append(text('b',r.current?[r.zone,r.secondary].filter(Boolean).join(' · '):t('과거 지번 · 합병 말소','Retired lot')),
      text('div',priceText(r)),text('div',[r.landUse,r.road].filter(v=>v&&v!=='지정되지않음').join(' · ')))
    const btn=text('button',t('토지 정보 · 도시계획 보기 ↗','Land and planning details ↗'))
    btn.type='button'
    btn.onclick=()=>details(r)
    infoBox.append(btn)
    box.append(infoBox)
  }
  function planPopup(f,point) {
    if(window.TwinlandStreetView?.isActive())return
    const a=f.properties, box=text('section','')
    box.append(text('strong',a.kind==='buildings'?[a.road,a.no].filter(Boolean).join(' ')||a.name:a.name))
    if (a.change) box.append(text('div',t('2021 고시 · ','2021 notice · ')+a.change))
    if (a.function) box.append(text('div',a.function))
    if (Number(a.floors)>0) box.append(text('div',t('지상 '+a.floors+'층',a.floors+' above-ground floors')))
    if (a.year) box.append(text('div',t('도형 원자료 ','Layer source ')+a.year+(a.num&&a.num!=='0000'?' · '+a.num:'')))
    if (a.ref) box.append(text('div',t('원자료 고시 식별자','Original plan ID')),text('div',a.ref))
    if (a.change) box.append(text('div',t('지도는 변경 전 도형입니다.','This shape predates the change.')))
    if (a.inside>.1) box.append(text('div',t('계획선과 겹치는 면적 ≈ ','Plan intersection ≈ ')+fmt(a.inside)))
    box.append(text('small','VWorld · '+a.layer))
    L.popup({className:'hanam-popup'}).setLatLng(point).setContent(box).openOn(map)
  }
  function paintTheme() {
    keybox.replaceChildren()
    if(!theme.value || is3D) return
    const entries=new Map()
    let legend=theme.selectedOptions[0].textContent
    if (tableColors[theme.value]) {
      legend+=theme.value==='price'?t(' · 2026.01 / ㎡',' · 2026.01 / m²'):t(' · 필지 단위',' · per parcel')
      tableColors[theme.value].forEach(([k,c])=>entries.set(k,c))
      for (const lot of lots) {
        const pair=themeClass(info?.get(lot.label))
        entries.set(...pair)
        outline(geom(lot),{color:'#fff6da',weight:.95,opacity:.88,fillColor:pair[1],fillOpacity:chosen.has(lot.label) ? .78:.21},pt=>popup(lot,pt))
      }
    } else {
      const facilities=theme.value==='facilities'
      if (facilities) legend+=t(' · 고시 변경 전 도형 포함',' · includes older plans')
      for (const f of planFeatures || []) {
        const a=f.properties
        if(facilities?!['roads','parking','parks'].includes(a.kind):a.kind!==theme.value)continue
        const key=a.kind==='roads'?a.change==='폐지'?'폐지':a.change?'변경 전':'도로':a.name
        const color=colors[key]||'#d5b58a'
        entries.set(key,color)
        outline(f.geometry,{color,weight:a.change?2.8:1.4,opacity:1,fillColor:color,fillOpacity:a.change ? .27:.55,dashArray:a.change?'6 5':null},pt=>planPopup(f,pt))
      }
    }
    const summary=text('summary',legend+' · VWorld')
    keybox.append(summary)
    const items=text('div','')
    for (const [name,color] of entries) {
      const mark=text('i','')
      mark.style.backgroundColor=color
      const label=text('span',name)
      label.prepend(mark)
      items.append(label)
    }
    keybox.append(items)
  }
  async function setTheme() {
    const tick=++themeSeq, next=theme.value
    flat()
    panel.close()
    if (!next) {draw();return}
    try {
      if(tableColors[next]) {
        if(!info) await loadInfo()
        if(active!=='vworld')await switchSource('vworld')
        if(tick!==themeSeq)return
        if(active!=='vworld') throw new Error('No live overlay')
      } else {
        if(!planFeatures) {
          planning ||= fetchData('/planning')
          planFeatures=(await planning).features.sort((a,b)=>b.properties.inside-a.properties.inside)
        }
      }
      if(tick!==themeSeq)return
      theme.value=next
      mode='union'
      keybox.open=true
      draw()
    } catch {
      if(tick!==themeSeq)return
      planning=null
      theme.value=''
      draw()
      notice(t('선택한 항목을 불러오지 못했습니다. 다시 시도해 주세요.','Layer unavailable. Try again.'))
    }
  }
  async function loadInfo() {
    const report=await fetchData('/info')
    info=new Map(report.lots.map(r=>[r.label,r]))
  }
  function popup(lot,point) {
    if(window.TwinlandStreetView?.isActive()) return
    const box=text('section','')
    box.append(text('strong', t('덕풍동 ','Deokpung-dong ')+lot.label+' · '+use(lot)),
      text('small',from(lot)+' · '+part(lot)),
      text('div',t('계획선 안 약 ','Inside ≈ ')+fmt(lot.inside)),
      text('div',t('필지 전체 약 ','Full ≈ ')+fmt(lot.area)))
    showData(lot,box)
    const btn=text('button',chosen.has(lot.label)?t('선택에서 제외','Deselect'):t('통합 영역에 추가','Add to selection'))
    btn.type='button'
    btn.onclick=()=>{chosen.has(lot.label)?chosen.delete(lot.label):chosen.add(lot.label);draw()}
    box.append(btn)
    L.popup({className:'hanam-popup',minWidth:208,maxHeight:Math.max(115,Math.min(320,map.getSize().y-105)),autoPanPaddingTopLeft:[12,70]}).setLatLng(point).setContent(box).openOn(map)
  }
  function labels() {
    markers.clearLayers()
    if(is3D || mode!=='lots' || !site) return
    const used=[]
    const ordered=lots.slice().sort((a,b)=>Number(chosen.has(b.label))-Number(chosen.has(a.label))||measure(b)-measure(a))
    for(const l of ordered) {
      const pt=centre(l), pos=map.latLngToContainerPoint(pt)
      if(!map.getBounds().contains(pt) || used.some(p=>Math.abs(p.x-pos.x)<68 && Math.abs(p.y-pos.y)<27)) continue
      used.push(pos)
      const elem=text('span',l.label)
      if(!chosen.has(l.label)) elem.className='unpicked'
      L.marker(pt,{icon:L.divIcon({className:'hanam-lot-label',html:elem,iconSize:[0,0]}),interactive:false,keyboard:false}).addTo(markers)
    }
  }
  function frame(bounds,zoom=17.5) {
    const size=map.getSize()
    map.fitBounds(bounds,{animate:false,maxZoom:zoom,paddingTopLeft:[Math.min(54,size.x*.075),Math.min(68,size.y*.2)],paddingBottomRight:[Math.min(55,size.x*.08),Math.min(55,size.y*.14)]})
  }
  function focus() {
    panel.close()
    map.closePopup()
    if (is3D) globe.focus()
    else frame(scope==='full' && mode!=='plan' ? L.geoJSON(fc(lots.map(l=>feature(l.geometry,'lot')))).getBounds():mapBounds)
  }
  function focusLot(id) {
    panel.close()
    flat()
    const l=locate(id)
    if (!l) return
    mode='lots'
    draw()
    frame(L.geoJSON(geom(l)).getBounds(),20)
    popup(l,centre(l))
  }
  function outline(geometry,style,action) {
    const layer=L.geoJSON(geometry,{interactive:!!action,style, smoothFactor:0, bubblingMouseEvents:false}).addTo(lines)
    if (action) layer.on('click',e=>action(e.latlng))
    return layer
  }
  function draw() {
    map.closePopup()
    lines.clearLayers()
    sets.set(active,chosen)
    const selected=lots.filter(l=>chosen.has(l.label))
    const key=[scope,active,current?.asOf, ...selected.map(l=>l.label)].join('|')
    if (key!==memo) {
      merged=union(selected)
      selectedArea=area(merged)
      memo=key
    }
    const count=merged.coordinates.length
    document.querySelectorAll('[data-view]').forEach(b=>press(b,b.dataset.view===mode))
    document.querySelectorAll('[data-scope]').forEach(b=>{press(b,b.dataset.scope===scope);b.disabled=mode==='plan'})
    const view=[]
    const edge={color:'#fff2cd',weight:1.6,dashArray:'5 5',fill:false,opacity:.94}
    if(mode==='plan'||mode==='lots'||is3D) theme.value=''
    paintTheme()
    if(mode==='plan'){
      outline(site.boundary,edge)
      outline(site.pads,{color:'#ffc365',weight:2.4,fillColor:'#ec9b33',fillOpacity:.33})
      view.push(feature(site.boundary,'plan'),feature(site.pads,'union'))
    } else {
      if (!inside()|| !selected.length) outline(site.boundary,edge)
      if (mode==='lots') {
        for(const l of lots) {
          const on=chosen.has(l.label), g=geom(l)
          outline(g,{color:on?'#fff1bc':'#d9d9d2',weight:on?1.35:1.1,opacity:on?1:.78,fillColor:on?'#f6a13e':'#201c15',fillOpacity:on ? .29:.22},pt=>popup(l,pt))
          if(on) view.push(feature(g,'lot',{label:l.label}))
        }
      }
      if(count) {
        outline(merged,{color:'#402007',weight:mode==='union'?5.4:3.5,opacity:.67,fill:false})
        outline(merged,{color:'#ffb753',weight:mode==='union'?3:2,opacity:1,fillColor:'#ffab3d',fillOpacity:mode==='union'&&!theme.value ? .21:0})
        if(mode==='union')view.push(feature(merged,'union'))
      }
    }
    const msg=active+'-'+[...chosen].join(',')
    if(lastSent!==msg){send('selection',{dataset:active,labels:[...chosen]});lastSent=msg}
    labels()
    globe.render(fc(view))
    const extent=t(inside()?'계획선 안':'필지 전체',inside()?'In plan':'Full lots')
    const allCount=number(chosen.size)
    $('#lot-total').textContent=mode==='plan'?t('2026.11.09 계획안','Plan · 2026.11.09'):allCount+' · '+t(count+'개 영역',count+' regions')
    $('#lot-area').textContent=mode==='plan'?t('점선 사업지 · 주황색 가상 대지','Dashes · site / Amber · pads'):extent+' ≈ '+fmt(selectedArea)
    const sourceInfo=active==='notice'?t('하남시 고시 제2021-135호 6~7쪽','Hanam Notice 2021-135 · pp. 6–7'):t('브이월드 연속지적도 · 조회 ','VWorld · fetched ')+new Date(current.asOf).toLocaleDateString(en?'en-US':'ko-KR',{timeZone:'Asia/Seoul'})
    $('.hanam-caption').textContent=sourceInfo+t(' · 도면 대조용',' · for reference')
    $('.hanam-caption').title=sourceInfo
    const difference=active==='notice'?t('고시도에만 있는 지번 ','Notice only '):t('브이월드에만 있는 지번 ','VWorld only ')
    const info=lots.map(l=>{
      const extra=active==='notice'?!site.liveLabels.includes(l.label):!baselots.some(a=>a.label===l.label)
      return {id:l.label,label:l.label,mapped:true,status:part(l),category:use(l),area:measure(l), source:extra?difference:from(l)}
    })
    panel.update({lots:info,selected:[...chosen],mode,area:selectedArea,parts:count,
      note:extent+' · '+t('2026.11.09 계획선과 겹치는 필지입니다. 면적은 도면에서 추정한 값입니다.','Candidates overlapping the Nov 9 plan. Approximate overlay areas only.')})
    if(!chosen.size && mode==='union') notice(t('지번별 지도나 목록에서 통합할 필지를 선택하세요.','Choose parcels on the map or in the list.'))
  }
  function bulk(raw) {
    const parts=raw.normalize('NFKC').replace(/(?:경기도|하남시|덕풍동|번지)/g,'').replace(/산\s+(?=\d)/g,'산').replace(/\s*[-–]\s*/g,'-').split(/[,;\s，]+/).filter(Boolean)
    const matches=new Set(), missing=new Set()
    for(const token of parts) {
      if(!locate(token)) missing.add(token)
      else matches.add(token)
    }
    if(!matches.size) throw new Error(t('목록에 일치하는 지번이 없습니다.','No matching lots in this layer.'))
    const search = $("#hlp-search-input")
    if (search.value) { search.value=""; search.dispatchEvent(new Event("input")) }
    chosen=matches
    mode='union'
    notice('')
    draw()
    if (!is3D) {
      const left=map.getSize().x>810 ? 346 : 26
      map.fitBounds(L.geoJSON(merged).getBounds(), {paddingTopLeft:[left,66],paddingBottomRight:[60,54],animate:false,maxZoom:19})
    }
    else globe.focus()
    return t(number(chosen.size)+' 선택',number(chosen.size)+' selected')+(missing.size?t(' · 미일치 ',' · not found ')+[...missing].slice(0,4).join(', '):'')
  }
  function download() {
    if(!chosen.size) return
    const extra={source:source(),extent:scope,plan:site.planDate,description:t('도면 대조용 추정 경계 · 측량 자료가 아닙니다.','Reference overlay only. Not a survey.')}
    const doc=fc([feature(merged,'union',{...extra,count:chosen.size,area_m2:+selectedArea.toFixed(2)}),
      ...lots.filter(l=>chosen.has(l.label)).map(l=>feature(geom(l),'lot',{...extra,label:l.label,category:l.category,partial:l.partial,area_m2:+measure(l).toFixed(2)}))])
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(doc)],{type:'application/geo+json'}))
    a.download='Hanam-Deokpung-'+active+'-'+scope+'-'+chosen.size+'.geojson'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),2000)
  }
  function viewSwitch(on) {
    is3D=on
    document.body.classList.toggle('mode-3d',on)
    press($('#mode-3d'),on)
    press($('#mode-2d'),!on)
  }
  function stopStreet() {
    if(window.TwinlandStreetView?.isActive()) window.TwinlandStreetView.deactivate()
  }
  function flat() {
    stopStreet()
    if(!is3D) return
    serial++
    globe.hide()
    viewSwitch(false)
    $('#mode-3d').disabled=false
    map.invalidateSize()
    notice('')
    labels()
  }
  async function three() {
    if(is3D) return
    stopStreet()
    panel.close()
    map.closePopup()
    const run=++serial
    if(theme.value){theme.value='';draw()}
    viewSwitch(true)
    $('#mode-3d').disabled=true
    notice(t('3D 지형을 준비하고 있습니다.','Opening 3D terrain…'),true)
    try {
      await globe.show()
      if(run===serial) notice('')
    } catch {
      if(run!==serial) return
      flat()
      notice(t('3D 지형에 연결할 수 없어 2D로 돌아왔습니다.','3D unavailable. Returned to 2D.'))
    } finally {
      if(run===serial) $('#mode-3d').disabled=false
    }
  }
  async function start() {
    loadInfo().catch(()=>notice(t('토지 상세 조회가 지연되고 있습니다.','Land lookup delayed.')))
    theme.onchange=setTheme
    site=await fetchData('')
    if(site.id!=='hanam-oncheon2'||!site.lots?.length) throw new Error('Site not ready')
    baselots=site.lots
    mapBounds=L.geoJSON(site.boundary).getBounds()
    frame(mapBounds)
    bases=window.initHanamBases(map)
    panel.mount({
      onChange(ids,nextMode){chosen=new Set(ids);mode=nextMode;notice('');draw()},
      onFocus:focusLot,onAdd:bulk,onExport:download,
      onReset(){themeSeq++;theme.value='';scope='inside';chosen=new Set(lots.map(l=>l.label));mode='union';notice('');draw();focus()}
    })
    await switchSource('notice')
    $('#mode-3d').onclick=three
    $('#mode-2d').onclick=flat
    $('#lot-toggle').addEventListener('click',stopStreet)
    document.addEventListener('click',e=>{if(e.target.closest('#street-toggle'))panel.close()},true)
    document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{mode=b.dataset.view;notice('');draw()})
    document.querySelectorAll('[data-source]').forEach(b=>b.onclick=()=>switchSource(b.dataset.source))
    document.querySelectorAll('[data-scope]').forEach(b=>b.onclick=()=>{scope=b.dataset.scope;draw();focus()})
    map.on('moveend zoomend',labels)
    new ResizeObserver(()=>map.invalidateSize({animate:false})).observe($('#map'))
    window.TwinlandMapShell={getSite:()=>'hanam'}
    window.TwinlandMap={getStatus:()=>({...bases.getStatus(),site:'hanam',parcelCount:lots.length,selectedCount:chosen.size,parts:merged.coordinates.length,area:selectedArea,mode,scope,theme:theme.value,source:active})}
    window.addEventListener('message',async e=>{
      if(e.origin!==origin || e.source!==window.parent || e.data?.source!=='twinverse-apart') return
      if(e.data.type==='locate' && ['notice','vworld'].includes(e.data.dataset)) {
        if(active!==e.data.dataset) await switchSource(e.data.dataset)
        if(active===e.data.dataset && locate(e.data.label)) focusLot(e.data.label)
      }
      if(e.data.type==='focus' && e.data.site==='hanam') {stopStreet();focus()}
    })
    if(window.parent!==window)window.parent.postMessage({source:'twinland-map',type:'ready',site:'hanam'},origin)
  }
  start().catch(err=>{
    console.error('Hanam map initialization', err.name)
    notice(t('지도 자료를 불러오지 못했습니다. 새로고침해 주세요.','Could not open site data. Please refresh.'),true)
  })
})()
