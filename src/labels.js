// Noms des villes et des sommets, posés sur le globe en HTML pour rester nets.
import { Cartesian2, Cartesian3, Math as CMath, SceneTransforms } from 'cesium'
import { CITIES } from './data/places.js'
import { clamp, distance } from './geo.js'
import { groundPool, waterPool } from './workers.js'

const MAX = 26

export class Labels {
  visible = true
  nearby = []
  #pool = []
  #shown = new Map()
  #since = 1
  #query = ''
  #busy = false
  #reserved = []
  #goal = null
  #goalFade = 0
  #hot = null

  constructor(root, globe, rig, surface, onPick) {
    Object.assign(this, { root, scene: globe.scene, rig, surface })
    for (const c of CITIES) c.point = Cartesian3.fromDegrees(c.lon, c.lat, 0)
    groundPool.run('heights', { points: CITIES.map((c) => [c.lon, c.lat]), z: 9 }).then((h) => {
      CITIES.forEach((c, i) => {
        c.h = h[i]
        c.point = Cartesian3.fromDegrees(c.lon, c.lat, h[i])
      })
    }, () => {})
    root.addEventListener('click', (e) => {
      const node = e.target.closest('button')
      if (node?.place) onPick(node.place)
    })
    this.#pointer(onPick)
  }

  /**
   * Les noms laissent passer la souris : on peut saisir la Terre ou incliner la vue même en partant d'une
   * étiquette. Le survol et le clic sont donc déduits de la position du pointeur.
   */
  #pointer(onPick) {
    const { canvas } = this.scene
    let down = null
    canvas.addEventListener('pointermove', (e) => this.#hover(this.#under(e)))
    canvas.addEventListener('pointerleave', () => this.#hover(null))
    canvas.addEventListener('pointerdown', (e) => (down = e.button === 0 ? [e.clientX, e.clientY] : null))
    canvas.addEventListener('pointerup', (e) => {
      const still = down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6
      down = null
      const node = still && !document.body.classList.contains('flying-bird') && this.#under(e)
      if (node) onPick(node.place)
    })
  }

  #under({ clientX, clientY }) {
    for (const node of this.#shown.values()) {
      const r = node.firstChild.getBoundingClientRect()
      if (clientX > r.left && clientX < r.right && clientY > r.top && clientY < r.bottom + 14) return node
    }
    return null
  }

  #hover(node) {
    if (node === this.#hot) return
    this.#hot?.classList.remove('hot')
    node?.classList.add('hot')
    this.#hot = node
    this.scene.canvas.style.cursor = node ? 'pointer' : ''
  }

  /** Désigne la destination d'un voyage : elle reste visible, en grand, jusqu'à l'arrivée. */
  aim(place) {
    const { lon, lat } = place
    this.#goal = { ...place, kind: 'goal', rank: -9, point: place.point ?? Cartesian3.fromDegrees(lon, lat, 0) }
    this.#goalFade = 1
  }

  async #refresh(height) {
    if (this.#busy) return
    if (height > 900000) {
      this.nearby = []
      this.#query = ''
      return
    }
    const view = this.rig.look()
    const c = this.scene.globe.ellipsoid.cartesianToCartographic(view.target)
    if (!c) return
    const z = clamp(Math.round(Math.log2(3.2e7 / Math.max(view.range, 1500))), 5, 13)
    const lon = CMath.toDegrees(c.longitude)
    const lat = CMath.toDegrees(c.latitude)
    const n = 2 ** z
    const query = `${z}/${Math.floor(((lon + 180) / 360) * n * 2)}/${Math.floor((lat / 90) * n)}`
    if (query === this.#query) return
    this.#busy = true
    try {
      const list = await waterPool.run('places', { lon, lat, z })
      this.#query = query
      this.nearby = list
        .filter((p) => !CITIES.some((k) => distance(k.lon, k.lat, p.lon, p.lat) < 9000 && (k.name === p.name || p.kind === 'city')))
        .map((p) => ({ ...p, point: Cartesian3.fromDegrees(p.lon, p.lat, p.h) }))
    } catch {
      // Sans réseau, les grandes villes restent affichées.
    } finally {
      this.#busy = false
    }
  }

  update(dt) {
    const height = this.rig.height
    this.#since += dt
    if (this.#since > 0.4) {
      this.#since = 0
      // Les noms ne passent jamais derrière l'altimètre, le titre ou les boutons.
      this.#reserved = [...document.querySelectorAll('.brand, .gauge, .where, .tools, .search, .measure:not([hidden]), #compare.open, body:not(.started) .intro')].map((el) => {
        const r = el.getBoundingClientRect()
        return [r.left - 6, r.top - 6, r.right + 6, r.bottom + 6]
      })
      this.#refresh(height)
    }
    const { camera, canvas } = this.scene
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const eye = camera.positionWC
    const horizon = Math.sqrt(Math.max(0, Cartesian3.magnitudeSquared(eye) - 6360000 ** 2)) * 1.02
    const limit = Math.min(horizon, Math.max(45000, height * 9))
    const maxRank = height > 9e6 ? 0.5 : height > 4e6 ? 1.5 : height > 1.5e6 ? 2.5 : 9
    const picked = []
    const pixel = new Cartesian2()
    const boxes = [...this.#reserved]
    if (this.#goal) {
      if (!this.rig.flying) this.#goalFade -= dt / 0.9
      const p = this.#goal
      const seen = Cartesian3.distance(eye, p.point) < horizon && SceneTransforms.worldToWindowCoordinates(this.scene, p.point, pixel)
      if (this.#goalFade <= 0) this.#goal = null
      else if (seen) {
        const x = clamp(pixel.x, 90, w - 90)
        const y = clamp(pixel.y, 150, h - 130)
        boxes.push([x - 150, y - 110, x + 150, y + 30])
        picked.push({ p, x, y, fade: clamp(this.#goalFade * 1.6, 0, 1) })
      }
    }
    if (this.visible) {
      const all = []
      for (const list of [CITIES, this.nearby]) {
        for (const p of list) {
          if (p.rank > maxRank || p.name === this.#goal?.name) continue
          const d = Cartesian3.distance(eye, p.point)
          if (d > limit || (list !== CITIES && d > Math.max(30000, height * 5)) || d < 500) continue
          all.push({ p, d, score: p.rank + (list === CITIES ? -1 : 0) + (this.#shown.has(p) ? -0.8 : 0) + (d / limit) * 2 })
        }
      }
      all.sort((a, b) => a.score - b.score)
      for (const { p, d } of all) {
        if (picked.length >= MAX) break
        if (!SceneTransforms.worldToWindowCoordinates(this.scene, p.point, pixel)) continue
        const { x, y } = pixel
        if (x < 30 || x > w - 30 || y < 90 || y > h - 110) continue
        if (this.surface.pieces?.hides(eye, p.point)) continue
        const half = p.name.length * 4.2 + 16
        const box = [x - half, y - 62, x + half, y + 4]
        if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue
        boxes.push(box)
        picked.push({ p, x, y, fade: clamp((limit - d) / (limit * 0.15), 0, 1) })
      }
    }

    const next = new Map()
    for (const item of picked) {
      const { p } = item
      let node = this.#shown.get(p)
      if (!node) {
        node = this.#pool.pop() ?? this.#make()
        node.place = p
        node.dataset.kind = p.kind === 'goal' ? 'city' : p.kind
        node.classList.toggle('goal', p.kind === 'goal')
        node.children[0].textContent = p.name
        node.children[1].textContent = p.ele ? `${p.ele.toLocaleString('fr-FR')} m` : (p.country ?? '')
        node.hidden = false
      }
      this.#shown.delete(p)
      node.style.transform = `translate(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px) translate(-50%, -100%)`
      node.style.opacity = item.fade.toFixed(2)
      next.set(p, node)
    }
    for (const node of this.#shown.values()) {
      node.hidden = true
      if (node === this.#hot) this.#hover(null)
      this.#pool.push(node)
    }
    this.#shown = next
  }

  #make() {
    const node = document.createElement('button')
    node.type = 'button'
    node.className = 'pin'
    node.append(document.createElement('b'), document.createElement('small'), document.createElement('i'))
    this.root.append(node)
    return node
  }

  /** Nom du lieu survolé, pour le bandeau d'information. */
  nearest(lon, lat, height) {
    const reach = clamp(height * 1.6, 7000, 60000)
    let best = null
    let score = Infinity
    for (const list of [CITIES, this.nearby]) {
      for (const p of list) {
        if (p.kind === 'peak' || p.rank > 3) continue
        const d = distance(lon, lat, p.lon, p.lat) * (list === CITIES ? 0.6 : 1 + Math.max(0, p.rank) * 0.15)
        if (d < reach && d < score) {
          best = p
          score = d
        }
      }
    }
    return best
  }
}
