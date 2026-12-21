// Noms des villes et des sommets, posés sur le globe en HTML pour rester nets.
import { Cartesian3, Math as CMath, Matrix4 } from 'cesium'
import { CITIES } from './data/places.js'
import { clamp, distance } from './geo.js'
import { groundPool, waterPool } from './workers.js'

const MAX = 26
/** En plein voyage, les noms défilent trop vite pour être lus : quelques grandes villes suffisent. */
const MAX_FLYING = 8
const AVOID = '.brand, .gauge, .where, .tools, .search, .measure:not([hidden]), #compare.open, body:not(.started) .intro'

export class Labels {
  visible = true
  nearby = []
  #pool = []
  #shown = new Map()
  #since = 1
  #sorted = 1
  #size = [innerWidth, innerHeight]
  #project = new Matrix4()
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
    new ResizeObserver(([{ contentRect: r }]) => (this.#size = [r.width, r.height])).observe(this.scene.canvas)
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
    if (this.rig.flying) return null
    for (const node of this.#shown.values()) {
      if (!node.aim) continue
      // Mesurée une seule fois : la position, elle, est déjà connue.
      node.box ??= [node.firstChild.offsetWidth / 2, node.offsetHeight, node.firstChild.offsetHeight]
      const [half, tall, head] = node.box
      const top = node.y - tall - (node === this.#hot ? 24 : 0)
      if (Math.abs(clientX - node.x) < half && clientY > top && clientY < node.y - tall + head + 14) return node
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
    this.#sorted = 1
    const goal = this.#goal
    // Une adresse trouvée par la recherche n'a pas d'altitude : on la demande, sans attendre.
    if (!place.point) groundPool.run('heights', { points: [[lon, lat]] }).then(([h]) => (goal.point = Cartesian3.fromDegrees(lon, lat, h)), () => {})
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
    const { flying } = this.rig
    this.#since += dt
    if (this.#since > 0.4 && !flying) {
      this.#since = 0
      // Les noms ne passent jamais derrière l'altimètre, le titre ou les boutons.
      this.#reserved = [...document.querySelectorAll(AVOID)].map((el) => {
        const r = el.getBoundingClientRect()
        return [r.left - 6, r.top - 6, r.right + 6, r.bottom + 6]
      })
      this.#refresh(this.rig.height)
    }
    const { camera } = this.scene
    Matrix4.multiply(camera.frustum.projectionMatrix, camera.viewMatrix, this.#project)
    this.#sorted += dt
    if (this.#goal && !flying) {
      this.#goalFade -= dt / 0.9
      if (this.#goalFade <= 0) {
        this.#goal = null
        this.#sorted = 1
      }
    }
    // Le choix des noms attend quelques images ; leur position, elle, suit chaque image.
    if (this.#sorted > (flying ? 0.2 : 0.07)) {
      this.#sorted = 0
      this.#choose(flying)
    }
    this.#draw(dt)
  }

  /** Position à l'écran, ou null derrière la caméra. Calculée sans lire la page, contrairement à SceneTransforms. */
  #pixel({ x, y, z }) {
    const m = this.#project
    const w = m[3] * x + m[7] * y + m[11] * z + m[15]
    if (w <= 0) return null
    const [width, height] = this.#size
    return [
      (0.5 + (0.5 * (m[0] * x + m[4] * y + m[8] * z + m[12])) / w) * width,
      (0.5 - (0.5 * (m[1] * x + m[5] * y + m[9] * z + m[13])) / w) * height,
    ]
  }

  #horizon(eye) {
    return Math.sqrt(Math.max(0, Cartesian3.magnitudeSquared(eye) - 6360000 ** 2)) * 1.02
  }

  /** Choisit les noms à montrer et leur opacité. */
  #choose(flying) {
    const { height } = this.rig
    const [w, h] = this.#size
    const eye = this.scene.camera.positionWC
    const limit = Math.min(this.#horizon(eye), Math.max(45000, height * 9))
    const maxRank = height > 9e6 || (flying && height > 1e6) ? 0.5 : height > 4e6 ? 1.5 : height > 1.5e6 ? 2.5 : 9
    const boxes = [...this.#reserved]
    const picked = new Map()
    if (this.#goal) {
      picked.set(this.#goal, 1)
      const at = this.#pixel(this.#goal.point)
      if (at) {
        const [x, y] = this.#inside(at)
        boxes.push([x - 150, y - 110, x + 150, y + 30])
      }
    }
    if (this.visible) {
      const all = []
      for (const list of flying ? [CITIES] : [CITIES, this.nearby]) {
        for (const p of list) {
          if (p.rank > maxRank || p.name === this.#goal?.name) continue
          const d = Cartesian3.distance(eye, p.point)
          if (d > limit || (list !== CITIES && d > Math.max(30000, height * 5)) || d < 500) continue
          all.push({ p, d, score: p.rank + (list === CITIES ? -1 : 0) + (this.#shown.get(p)?.aim ? -0.8 : 0) + (d / limit) * 2 })
        }
      }
      all.sort((a, b) => a.score - b.score)
      for (const { p, d } of all) {
        if (picked.size >= (flying ? MAX_FLYING : MAX)) break
        const at = this.#pixel(p.point)
        if (!at) continue
        const [x, y] = at
        if (x < 30 || x > w - 30 || y < 90 || y > h - 110) continue
        if (this.surface.pieces?.hides(eye, p.point)) continue
        const half = p.name.length * 4.2 + 16
        const box = [x - half, y - 62, x + half, y + 4]
        if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue
        boxes.push(box)
        picked.set(p, clamp((limit - d) / (limit * 0.15), 0, 1))
      }
    }
    for (const [p, node] of this.#shown) if (!picked.has(p)) node.aim = 0
    for (const [p, aim] of picked) (this.#shown.get(p) ?? this.#show(p)).aim = aim
  }

  #inside([x, y]) {
    return [clamp(x, 90, this.#size[0] - 90), clamp(y, 150, this.#size[1] - 130)]
  }

  /** Place les noms choisis, et fait apparaître ou disparaître chacun en fondu. */
  #draw(dt) {
    const eye = this.scene.camera.positionWC
    const step = dt / 0.22
    for (const [p, node] of this.#shown) {
      const goal = p === this.#goal
      let { aim } = node
      let at = this.#pixel(p.point)
      if (goal) {
        aim = clamp(this.#goalFade * 1.6, 0, 1)
        if (at) at = Cartesian3.distance(eye, p.point) < this.#horizon(eye) ? this.#inside(at) : null
      }
      if (!at) aim = 0
      node.fade = this.rig.calm ? aim : clamp(aim, node.fade - step, node.fade + step)
      if (!goal && !aim && node.fade < 0.01) {
        this.#release(p, node)
        continue
      }
      if (at) {
        const place = `translate(${at[0].toFixed(1)}px, ${at[1].toFixed(1)}px) translate(-50%, -100%)`
        if (place !== node.placed) node.style.transform = node.placed = place
        ;[node.x, node.y] = at
      }
      const fade = node.fade.toFixed(2)
      if (fade !== node.faded) node.style.opacity = node.faded = fade
    }
  }

  #show(p) {
    const node = this.#pool.pop() ?? this.#make()
    node.place = p
    node.box = null
    node.fade = 0
    node.dataset.kind = p.kind === 'goal' ? 'city' : p.kind
    node.classList.toggle('goal', p.kind === 'goal')
    node.children[0].textContent = p.name
    node.children[1].textContent = p.ele ? `${p.ele.toLocaleString('fr-FR')} m` : (p.country ?? '')
    node.hidden = false
    this.#shown.set(p, node)
    return node
  }

  #release(p, node) {
    node.hidden = true
    if (node === this.#hot) this.#hover(null)
    this.#shown.delete(p)
    this.#pool.push(node)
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
