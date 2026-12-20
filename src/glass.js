// Liquid Glass : chaque surface `.glass` se comporte comme une lentille bombée. Le bord dévie réellement
// l'image de la Terre qui passe derrière, avec un léger arc-en-ciel, comme une goutte posée sur l'écran.
// La réfraction utilise un filtre SVG en arrière-plan, que seul Chromium sait afficher ; ailleurs, la feuille
// de style prend le relais avec un verre dépoli.

const NS = 'http://www.w3.org/2000/svg'
const chromium = (navigator.userAgentData?.brands ?? []).some((b) => b.brand === 'Chromium')
let defs
let serial = 0

function svg(name, attrs, parent) {
  const el = document.createElementNS(NS, name)
  for (const k in attrs) el.setAttribute(k, attrs[k])
  parent?.append(el)
  return el
}

/** Carte de déviation d'un rectangle arrondi : rouge = décalage horizontal, vert = vertical, gris = aucun. */
function lensMap(w, h, radius, bezel) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(w, h)
  const r = Math.min(radius, w / 2, h / 2)
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      // Distance au bord d'un rectangle arrondi, et direction vers ce bord.
      const px = x + 0.5 - w / 2
      const py = y + 0.5 - h / 2
      const qx = Math.abs(px) - (w / 2 - r)
      const qy = Math.abs(py) - (h / 2 - r)
      const ox = Math.max(qx, 0)
      const oy = Math.max(qy, 0)
      const depth = r - Math.hypot(ox, oy) - Math.min(Math.max(qx, qy), 0)
      let nx = 0
      let ny = 0
      if (ox > 0 || oy > 0) {
        const l = Math.hypot(ox, oy) || 1
        nx = (ox / l) * Math.sign(px)
        ny = (oy / l) * Math.sign(py)
      } else if (qx > qy) nx = Math.sign(px)
      else ny = Math.sign(py)
      // Profil bombé : la pente, donc la déviation, devient forte tout près du bord.
      const t = Math.min(1, Math.max(0, depth / bezel))
      const bend = (1 - t) ** 2.2
      img.data[i] = 128 - nx * bend * 127
      img.data[i + 1] = 128 - ny * bend * 127
      img.data[i + 2] = 128
      img.data[i + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL()
}

function refract(el, lens) {
  if (!defs) return
  const w = Math.round(el.offsetWidth)
  const h = Math.round(el.offsetHeight)
  if (!w || !h || (lens.w === w && lens.h === h)) return
  Object.assign(lens, { w, h })
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
  const bezel = Math.min(Number(el.dataset.bezel) || 22, Math.min(w, h) / 2)
  const pull = Number(el.dataset.pull) || 46
  const id = `lens-${++serial}`
  const filter = svg('filter', { id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })
  svg('feImage', { href: lensMap(w, h, radius, bezel), x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' }, filter)
  svg('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: el.dataset.frost ?? 1.6, result: 'soft' }, filter)
  // Trois déviations légèrement différentes : le verre disperse les couleurs sur son pourtour.
  const bands = [['r', 1.1, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0'], ['g', 1, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0'], ['b', 0.9, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0']]
  for (const [name, k, values] of bands) {
    svg('feDisplacementMap', { in: 'soft', in2: 'map', scale: pull * k, xChannelSelector: 'R', yChannelSelector: 'G', result: `d${name}` }, filter)
    svg('feColorMatrix', { in: `d${name}`, type: 'matrix', values, result: name }, filter)
  }
  svg('feBlend', { in: 'r', in2: 'g', mode: 'screen', result: 'rg' }, filter)
  svg('feBlend', { in: 'rg', in2: 'b', mode: 'screen', result: 'rgb' }, filter)
  svg('feColorMatrix', { in: 'rgb', type: 'saturate', values: 1.35 }, filter)
  defs.append(filter)
  el.style.backdropFilter = `url(#${id})`
  lens.filter?.remove()
  lens.filter = filter
}

/** Abandonne la réfraction au profit d'un verre dépoli, bien moins coûteux. Renvoie false si c'était déjà fait. */
export function plainGlass() {
  if (!defs) return false
  defs.parentNode.remove()
  defs = undefined
  document.querySelectorAll('.glass').forEach((el) => (el.style.backdropFilter = ''))
  return true
}

export function liquidGlass() {
  const surfaces = [...document.querySelectorAll('.glass')]
  if (chromium) {
    defs = svg('defs', {}, svg('svg', { width: 0, height: 0, style: 'position:fixed' }, document.body))
    const lenses = new Map(surfaces.map((el) => [el, {}]))
    const timers = new Map()
    const watch = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        clearTimeout(timers.get(target))
        timers.set(target, setTimeout(() => refract(target, lenses.get(target)), 60))
      }
    })
    surfaces.forEach((el) => watch.observe(el))
  }

  // Le reflet du pourtour suit la lumière : ici, la position du pointeur.
  addEventListener('pointermove', (e) => {
    for (const el of surfaces) {
      const r = el.getBoundingClientRect()
      if (!r.width) continue
      const dx = e.clientX - r.left - r.width / 2
      const dy = e.clientY - r.top - r.height / 2
      el.style.setProperty('--sheen', `${Math.round((Math.atan2(dy, dx) * 180) / Math.PI + 90)}deg`)
      el.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`)
      el.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`)
    }
  }, { passive: true })
}

/** Fait glisser une goutte sous l'élément actif ; elle s'étire pendant le trajet puis reprend sa forme. */
export function moveDrop(drop, target, calm) {
  if (!target) {
    drop.style.opacity = '0'
    return
  }
  const from = { x: drop.offsetLeft, w: drop.offsetWidth }
  const to = { x: target.offsetLeft - 16, w: target.offsetWidth + 32 }
  const shown = drop.style.opacity === '1'
  Object.assign(drop.style, { left: `${to.x}px`, width: `${to.w}px`, opacity: '1' })
  if (!shown || calm || from.x === to.x) return
  const left = Math.min(from.x, to.x)
  const right = Math.max(from.x + from.w, to.x + to.w)
  drop.animate([
    { left: `${from.x}px`, width: `${from.w}px`, transform: 'scaleY(1)' },
    { left: `${left}px`, width: `${right - left}px`, transform: 'scaleY(0.82)', offset: 0.4 },
    { left: `${to.x}px`, width: `${to.w}px`, transform: 'scaleY(1.1)', offset: 0.78 },
    { left: `${to.x}px`, width: `${to.w}px`, transform: 'scaleY(1)' },
  ], { duration: 560, easing: 'cubic-bezier(0.3, 0.7, 0.2, 1)' })
}
