// Button action fetches a browser-only credential with the user's first Street View request.
(() => {
  let pending
  window.loadTwinlandStreetKey = () => {
    if (pending) return pending
    pending = fetch('/api/vworld/street-config', {
      headers: { 'X-TwinLand-Map': 'street' },
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(8000)
    }).then(async response => {
      if (!response.ok) throw new Error('Street View not configured')
      return String((await response.json()).key || '').trim()
    }).catch(() => { pending = null; return '' })
    return pending
  }

  const en = document.documentElement.lang === 'en'
  const controls = document.createElement('div')
  controls.className = 'globe-options'
  for (const [id, text] of [['toggle-google-3d', en ? 'Google 3D' : 'Google 실사'], ['toggle-osm-buildings', en ? 'OSM buildings' : 'OSM 건물']]) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'mode-btn'
    button.disabled = true
    button.setAttribute('aria-pressed', 'false')
    button.dataset.globe = id
    button.textContent = text
    controls.append(button)
  }
  document.querySelector('.view-toggle')?.after(controls)
})()
