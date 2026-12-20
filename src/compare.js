// Pose des montagnes, des monuments et des pays à leur vraie taille, là où se trouve le visiteur.
// Les solides viennent de worker/pieces.js et ne sont jamais mis à l'échelle : on ne fait que les déplacer.
import {
  Cartesian2, Cartesian3, Cartographic, Color, Ellipsoid, IntersectionTests, Material, Math as CMath, Matrix3, Matrix4, PolylineCollection,
  Quaternion, Ray, SceneTransforms, Transforms,
} from 'cesium'
import { localSun, solid } from './city3d.js'
import { RAD, distance, smoothstep } from './geo.js'
import { capOf, formatArea, formatHeight, lineUp, travel, viewRange } from './lineup.js'
import { piecePool } from './workers.js'
import { reliefHeight } from './worker/relief.js'

export const MAX_PIECES = 8
// Depuis l'espace, une montagne n'a pas de voisinage : on la pose à côté d'une ville connue.
const PARIS = { lon: 2.2945, lat: 48.8584, heading: 128 * RAD }
const FAR = 400000

const line = (alpha) => Material.fromType('PolylineOutline', {
  color: Color.fromCssColorString('#ffe28a').withAlpha(alpha), outlineColor: Color.fromCssColorString('#0a1626').withAlpha(alpha * 0.6), outlineWidth: 1.2,
})
const tickStep = (h) => [10, 50, 100, 500, 1000].find((s) => h / s <= 10) ?? 1000
const degrees = (carto) => [CMath.toDegrees(carto.longitude), CMath.toDegrees(carto.latitude)]

export class Compare {
  items = []
  /** Altitudes comptées depuis la mer ; sinon, chaque relief est posé au sol par son point le plus bas. */
  fromSea = true
  onChange = () => {}
  onDrop = () => {}
  #serial = 0
  #anchor = null
  #held = null
  #rulers
  #light = matchMedia('(pointer: coarse)').matches || (navigator.deviceMemory ?? 8) < 4

  constructor(scene, rig, surface, root, bird) {
    Object.assign(this, { scene, rig, surface, root, bird })
    this.#rulers = scene.primitives.add(new PolylineCollection())
    this.#drag()
  }

  // --- Ajouter, retirer, ranger ---------------------------------------------

  async add(entry) {
    const same = this.items.find((i) => i.name === entry.name && i.type === entry.type)
    if (same) {
      this.show([same])
      return
    }
    if (this.items.length >= MAX_PIECES) throw new Error('plein')
    const item = { ...entry, id: ++this.#serial, low: 0, grow: 0, lon: 0, lat: 0, ready: false }
    this.items.push(item)
    const node = document.createElement('div')
    node.className = 'measure'
    node.hidden = true
    node.append(document.createElement('b'), document.createElement('small'))
    node.firstChild.textContent = item.name
    this.root.append(node)
    item.node = node
    this.#settle(item)
    this.onChange()
    this.show(this.#family(item))
    try {
      const { type, name, lon, lat, radius, id, keep } = entry
      const built = await piecePool().run('piece', { type, name, lon, lat, radius, id, keep, light: this.#light })
      if (!this.items.includes(item)) return
      const { glb, radius: reach = item.radius, lon: homeLon, lat: homeLat, ...rest } = built
      Object.assign(item, rest, { radius: type === 'landmark' ? item.radius : reach, reach })
      item.height ||= type === 'country' ? 0 : built.high
      const { model, shader } = await solid(glb, Matrix4.IDENTITY, 0)
      if (!this.items.includes(item)) {
        model.destroy()
        return
      }
      Object.assign(item, { model, shader })
      this.#place(item)
      this.scene.primitives.add(model)
      if (type === 'country') this.#outline(item)
      model.readyEvent.addEventListener(() => (item.ready = true))
      this.onChange()
    } catch (error) {
      this.remove(item)
      throw error
    }
  }

  remove(item) {
    const i = this.items.indexOf(item)
    if (i < 0) return
    this.items.splice(i, 1)
    item.node.remove()
    if (item.model) this.scene.primitives.remove(item.model)
    if (item.border) this.scene.primitives.remove(item.border)
    for (const l of item.lines ?? []) this.#rulers.remove(l)
    if (!this.items.length) this.#anchor = null
    this.onChange()
  }

  clear() {
    for (const item of [...this.items]) this.remove(item)
  }

  /** Un relief posé couvre le sol : rien ne doit se dessiner au travers. */
  get covers() {
    return this.items.some((i) => i.type === 'relief' && i.ready)
  }

  /** Trois rangées : les monuments devant, les montagnes derrière, les pays au-dessus. */
  #family(item) {
    return this.items.filter((i) => i.type === item.type)
  }

  #here() {
    const view = this.rig.look()
    const g = Cartographic.fromCartesian(view.target)
    const [lon, lat] = degrees(g)
    return { lon, lat, heading: view.heading, range: view.range }
  }

  #settle(item) {
    const here = this.#here()
    const land = item.type !== 'country'
    const kept = this.items.filter((i) => i !== item && (i.type === 'country') !== land)
    if (!this.#anchor || !kept.length) {
      this.#anchor = land && here.range > FAR ? PARIS : here
    } else {
      // Le visiteur est parti ailleurs depuis : toute la rangée le rejoint.
      const size = Math.max(...kept.map((i) => i.radius), item.radius)
      const away = Math.min(...kept.map((i) => distance(i.lon, i.lat, here.lon, here.lat)))
      if (here.range < FAR && away > size * 8 + here.range * 2) {
        this.#anchor = here
        for (const type of ['relief', 'landmark', 'country']) this.#arrange(type)
      }
    }
    this.#arrange(item.type)
  }

  #arrange(type) {
    const row = this.items.filter((i) => i.type === type)
    if (!row.length) return
    const anchor = type === 'landmark' ? this.#clearing(row) : type === 'country' ? { ...this.#anchor, heading: 0 } : this.#anchor
    lineUp(row, anchor, { centred: type === 'country', back: type === 'relief' ? 1500 : 0 }).forEach(([lon, lat], i) => {
      row[i].goal = { lon, lat }
      if (!row[i].model) Object.assign(row[i], { lon, lat })
    })
  }

  /** Cherche tout près un terrain dégagé et plat : un monument n'a rien à faire au milieu d'un immeuble. */
  #clearing(row) {
    const { city } = this.surface
    let best = this.#anchor
    let least = Infinity
    for (let i = 0; i < 90; i++) {
      const [lon, lat] = travel(this.#anchor.lon, this.#anchor.lat, i * 2.4, 75 * Math.sqrt(i))
      const spot = { ...this.#anchor, lon, lat }
      let cost = 75 * Math.sqrt(i) * 0.02
      lineUp(row, spot).forEach(([x, y], k) => {
        const heights = []
        for (let j = 0; j < 9; j++) {
          const at = travel(x, y, j * 0.785, j === 8 ? 0 : row[k].radius * 0.8)
          if (city?.enabled && city.roofAt(...at) > 0) cost += 8
          heights.push(this.surface.heightAt(Cartographic.fromDegrees(...at)))
        }
        cost += (Math.max(...heights) - Math.min(...heights)) / Math.max(8, row[k].radius * 0.1)
      })
      if (cost < least) [least, best] = [cost, spot]
    }
    return best
  }

  /** Fait venir toute la comparaison là où l'on se trouve. */
  bring() {
    const here = this.#here()
    this.#anchor = here.range > FAR && this.items.some((i) => i.type !== 'country') ? PARIS : here
    for (const type of ['relief', 'landmark', 'country']) this.#arrange(type)
    this.show()
  }

  /** Part de la largeur que le panneau ouvert laisse libre. */
  get #free() {
    const wide = this.scene.canvas.clientWidth
    return wide > 720 && document.body.classList.contains('comparing') ? (wide - 370) / wide : 1
  }

  /** Recule ou avance jusqu'à bien voir ces éléments. Sans précision : tout ce qui se compare entre soi. */
  show(items) {
    const land = this.items.filter((i) => i.type !== 'country')
    const group = items?.length ? items : land.length ? land : this.items
    if (!group.length) return
    const at = group.map((i) => ({ ...(i.goal ?? { lon: i.lon, lat: i.lat }), radius: i.radius, height: this.#tall(i) }))
    if (group[0].type === 'country') this.#frameCap(at)
    else this.#frameRow(at, group.every((i) => i.type === 'landmark'))
  }

  #frameCap(discs) {
    const { canvas, camera } = this.scene
    const cap = capOf(discs)
    const [w, h] = [canvas.clientWidth, canvas.clientHeight]
    const half = Math.tan(camera.frustum.fov / 2)
    // Demi-ouverture utile de l'image, une fois retirés le panneau et les boutons du bas.
    const open = half * Math.min((w * this.#free) / Math.max(w, h), (h * 0.74) / Math.max(w, h))
    const a = Math.min(cap.angle, 1.35)
    const range = Math.min(24000000, 6371000 * ((Math.sin(a) * 1.08) / open - (1 - Math.cos(a))))
    const shift = Math.min(0.6, (range * half * (w / Math.max(w, h)) * (1 - this.#free)) / 6371000)
    const [lon, lat] = travel(cap.lon, cap.lat, -Math.PI / 2, shift * 6371000)
    this.rig.flyTo({ lon, lat, heading: 0, pitch: -89, range, bare: true }, { circle: false })
  }

  #frameRow(at, small) {
    const { heading } = this.#anchor
    const { canvas, camera } = this.scene
    const spread = at.map((p) => {
      const dx = (((p.lon - at[0].lon + 540) % 360) - 180) * 111320 * Math.cos(at[0].lat * RAD)
      const dy = (p.lat - at[0].lat) * 110950
      return { x: dx * Math.cos(heading) - dy * Math.sin(heading), y: dx * Math.sin(heading) + dy * Math.cos(heading), r: p.radius }
    })
    const left = Math.min(...spread.map((s) => s.x - s.r))
    const right = Math.max(...spread.map((s) => s.x + s.r))
    const y = (Math.min(...spread.map((s) => s.y - s.r)) + Math.max(...spread.map((s) => s.y + s.r))) / 2
    const height = Math.max(...at.map((p) => p.height))
    const wide = canvas.clientWidth
    const range = viewRange({ width: ((right - left) * 1.16) / this.#free, height: height * 1.7, depth: Math.max(...spread.map((s) => s.r)) },
      wide / canvas.clientHeight, camera.frustum.fov)
    // Le panneau ouvert cache la gauche de l'écran : on décale la vue d'autant.
    const across = 2 * range * Math.tan(camera.frustum.fov / 2) * Math.min(1, wide / canvas.clientHeight)
    const x = (left + right) / 2 - (across * (1 - this.#free)) / 2
    const east = x * Math.cos(heading) + y * Math.sin(heading)
    const north = -x * Math.sin(heading) + y * Math.cos(heading)
    this.rig.flyTo({
      lon: at[0].lon + east / (111320 * Math.cos(at[0].lat * RAD)), lat: at[0].lat + north / 110950, rise: height * 0.36, bare: true,
      heading: CMath.toDegrees(heading), pitch: small ? -9 : -15, range: Math.max(260, range),
    }, { circle: false })
  }

  // --- Mesures ----------------------------------------------------------------

  /** Altitude du pied de l'élément et hauteur affichée au-dessus de ce pied. */
  #tall(item) {
    return item.type === 'relief' && !this.fromSea ? item.height - item.low : item.height
  }

  /** Grandeur comparée : surface pour un pays, hauteur pour le reste. */
  value(item) {
    return item.type === 'country' ? item.area : this.#tall(item)
  }

  text(item) {
    return item.type === 'country' ? formatArea(item.area) : item.height ? formatHeight(this.#tall(item)) : ''
  }

  // --- Position ---------------------------------------------------------------

  #base(item) {
    const carto = Cartographic.fromDegrees(item.lon, item.lat)
    const offset = this.surface.offset(item.lon, item.lat)
    if (item.type === 'country') {
      // Un petit pays glissé sur un grand se pose dessus au lieu de disparaître dessous.
      const under = this.items.filter((i) => i.type === 'country' && i.ready && i.area > item.area && distance(i.lon, i.lat, item.lon, item.lat) < i.radius + item.radius)
      return offset + Math.max(0, ...under.map((i) => i.base + i.top))
    }
    // Au bord de la mer, l'eau du morceau se confondrait avec celle du globe : on le pose quelques mètres plus haut.
    if (item.type === 'relief' && this.fromSea) return offset + (item.low < 1 ? 4 + item.radius * 0.0004 : 0)
    const ground = this.surface.heightAt(carto)
    if (item.type === 'relief') return ground - item.low
    return Math.max(ground, this.topAt(carto, item) ?? 0)
  }

  #place(item) {
    const base = this.#base(item)
    item.base = base
    item.frame = Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(item.lon, item.lat, base), undefined, item.frame)
    item.inverse = Matrix4.inverseTransformation(item.frame, item.inverse ?? new Matrix4())
    if (item.model) item.model.modelMatrix = item.frame
    if (item.border) item.border.modelMatrix = item.frame
  }

  #outline(item) {
    item.border = this.scene.primitives.add(new PolylineCollection({ modelMatrix: item.frame }))
    for (const flat of item.outline) {
      if (flat.length < 12) continue
      const points = Cartesian3.unpackArray(flat)
      item.border.add({ positions: points, loop: true, width: 3, material: line(0.95) })
    }
  }

  /** Altitude du dessus d'un relief ou d'un monument à cet endroit, ou null. */
  topAt(carto, except) {
    let top = null
    for (const item of this.items) {
      if (item === except || !item.ready || item.type === 'country') continue
      const h = this.#over(item, Matrix4.multiplyByPoint(item.inverse, Cartesian3.fromRadians(carto.longitude, carto.latitude, item.base), new Cartesian3()))
      if (h !== null) top = Math.max(top ?? 0, item.base + h)
    }
    return top
  }

  #over(item, p) {
    if (item.type === 'relief') return reliefHeight(item, p.x, p.y)
    // Un monument occupe à peu près un cône : large au pied, étroit au sommet.
    const t = 1 - Math.hypot(p.x, p.y) / Math.max(12, item.reach * 0.8)
    return t > 0 ? item.high * Math.min(1, t * 1.6) : null
  }

  /** Premier point d'un relief posé touché par ce rayon. */
  pick(ray, steps = 150) {
    let best = null
    for (const item of this.items) {
      if (item.type !== 'relief' || !item.ready) continue
      const t = this.#march(item, ray, steps)
      if (t !== null && (best === null || t < best)) best = t
    }
    return best === null ? undefined : Ray.getPoint(ray, best)
  }

  #march(item, ray, steps) {
    const o = Matrix4.multiplyByPoint(item.inverse, ray.origin, new Cartesian3())
    const d = Matrix4.multiplyByPointAsVector(item.inverse, ray.direction, new Cartesian3())
    // Tronçon du rayon dans le cylindre qui contient le morceau.
    const a = d.x * d.x + d.y * d.y
    const b = o.x * d.x + o.y * d.y
    const c = o.x * o.x + o.y * o.y - item.radius ** 2
    let [from, to] = [0, Infinity]
    if (a > 1e-12) {
      const q = b * b - a * c
      if (q <= 0) return null
      from = Math.max(0, (-b - Math.sqrt(q)) / a)
      to = (-b + Math.sqrt(q)) / a
    } else if (c > 0) return null
    if (Math.abs(d.z) > 1e-9) {
      const [p, q] = [(item.high + 1 - o.z) / d.z, -o.z / d.z]
      from = Math.max(from, Math.min(p, q))
      to = Math.min(to, Math.max(p, q))
    } else if (o.z > item.high || o.z < 0) return null
    if (!(to > from)) return null
    const below = (t) => {
      const x = o.x + d.x * t
      const y = o.y + d.y * t
      return (o.z + d.z * t) - ((reliefHeight(item, x, y) ?? 0) - (x * x + y * y) / 12742000) <= 0
    }
    let last = from
    for (let i = 0; i <= steps; i++) {
      const t = from + ((to - from) * (i + 0.001)) / (steps + 0.002)
      if (!below(t)) {
        last = t
        continue
      }
      let [lo, hi] = [last, t]
      for (let k = 0; k < 14; k++) {
        const m = (lo + hi) / 2
        if (below(m)) hi = m
        else lo = m
      }
      return hi
    }
    return null
  }

  /** Un élément posé cache-t-il ce point ? */
  hides(eye, point) {
    for (const item of this.items) {
      if (item.type !== 'country' || !item.ready || !item.shown) continue
      const p = Matrix4.multiplyByPoint(item.inverse, point, new Cartesian3())
      if (p.z > -6371000 && this.#inside(item, p)) return true
    }
    if (!this.items.some((i) => i.type === 'relief' && i.ready)) return false
    const ray = new Ray(eye, Cartesian3.subtract(point, eye, new Cartesian3()))
    const hit = this.pick(ray, 40)
    return Boolean(hit) && Cartesian3.distance(eye, hit) < Cartesian3.distance(eye, point) * 0.985
  }

  // --- Déplacement à la souris ou au doigt -------------------------------------

  /** Élément sous le pointeur, et altitude du point touché. */
  #under(x, y) {
    if (!this.items.length || this.bird.active) return null
    const ray = this.scene.camera.getPickRay(new Cartesian2(x, y))
    if (!ray) return null
    const ground = this.surface.pick(ray)
    const limit = ground ? Cartesian3.distance(ray.origin, ground) : Infinity
    let best = null
    for (const item of this.items) {
      if (!item.ready) continue
      let t = null
      if (item.type === 'relief') t = this.#march(item, ray, 60)
      else if (item.type === 'landmark') {
        const p = Matrix4.multiplyByPoint(item.inverse, ray.origin, new Cartesian3())
        const d = Matrix4.multiplyByPointAsVector(item.inverse, ray.direction, new Cartesian3())
        // Point du rayon le plus proche de l'axe du monument, avec une marge pour le saisir facilement.
        const near = -(p.x * d.x + p.y * d.y) / (d.x * d.x + d.y * d.y || 1)
        const [gx, gy, gz] = [p.x + d.x * near, p.y + d.y * near, p.z + d.z * near]
        const width = Math.max(near * 0.012, item.reach * (gz > item.high * 0.4 ? 0.4 : 0.9))
        if (near > 0 && Math.hypot(gx, gy) < width && gz > -item.reach * 0.5 && gz < item.high) t = near
      } else if (item.shown) {
        const hit = this.#shell(ray, item.top + item.base)
        const p = hit && Matrix4.multiplyByPoint(item.inverse, hit, new Cartesian3())
        if (p && p.z > -6371000 && this.#inside(item, p)) t = Cartesian3.distance(ray.origin, hit)
      }
      if (t !== null && t < limit * 1.02 && (!best || t < best.t)) best = { item, t }
    }
    if (!best) return null
    // Trop près, l'élément remplit l'écran : le geste sert à se promener dessus, pas à le déplacer.
    if (best.t < best.item.radius * 1.5) return null
    const point = Ray.getPoint(ray, best.t)
    return { item: best.item, height: Cartographic.fromCartesian(point).height, point }
  }

  #shell(ray, height) {
    const e = new Ellipsoid(6378137 + height, 6378137 + height, 6356752.314 + height)
    const hit = IntersectionTests.rayEllipsoid(ray, e)
    return hit && hit.start > 0 ? Ray.getPoint(ray, hit.start) : undefined
  }

  #inside({ flat }, p) {
    const r = Math.hypot(p.x, p.y)
    const c = Math.atan2(r, p.z + 6371000)
    const k = r ? (2 * 6371007 * Math.sin(c / 2)) / r : 0
    const [x, y] = [p.x * k, p.y * k]
    let inside = false
    for (const ring of flat) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        if (ring[i + 1] > y !== ring[j + 1] > y && x < ((ring[j] - ring[i]) * (y - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) inside = !inside
      }
    }
    return inside
  }

  #drag() {
    const { canvas, screenSpaceCameraController: controls } = this.scene
    const fingers = new Set()
    const glide = controls.inertiaSpin
    const release = (e) => {
      fingers.delete(e.pointerId)
      if (this.#held?.id !== e.pointerId) return
      const { item, moved } = this.#held
      this.#held = null
      // Sans cela, Cesium lancerait la carte avec l'élan du geste qu'on vient de finir.
      controls.inertiaSpin = 1
      controls.enableInputs = this.rig.enabled
      document.body.classList.remove('carrying')
      if (moved) this.onDrop(item)
    }
    canvas.addEventListener('pointerdown', (e) => {
      fingers.add(e.pointerId)
      controls.inertiaSpin = glide
      if (fingers.size > 1 && this.#held) release({ pointerId: this.#held.id })
      if (e.button !== 0 || e.ctrlKey || fingers.size > 1) return
      const hit = this.#under(e.offsetX, e.offsetY)
      if (!hit) return
      canvas.setPointerCapture(e.pointerId)
      controls.enableInputs = false
      hit.item.goal = null
      this.#held = { ...hit, id: e.pointerId, moved: false, x: e.clientX, y: e.clientY, lon: hit.item.lon, lat: hit.item.lat }
      document.body.classList.add('carrying')
    })
    let checked = 0
    canvas.addEventListener('pointermove', (e) => {
      const held = this.#held
      if (!held) {
        if (e.pointerType === 'touch' || e.buttons || performance.now() - checked < 60) return
        checked = performance.now()
        document.body.classList.toggle('on-piece', Boolean(this.#under(e.offsetX, e.offsetY)))
        return
      }
      if (held.id !== e.pointerId) return
      if (!held.moved && Math.hypot(e.clientX - held.x, e.clientY - held.y) < 4) return
      const ray = this.scene.camera.getPickRay(new Cartesian2(e.offsetX, e.offsetY))
      const now = ray && this.#shell(ray, held.height)
      if (!now) return
      const [a, b] = [Cartesian3.normalize(held.point, new Cartesian3()), Cartesian3.normalize(now, new Cartesian3())]
      const angle = Cartesian3.angleBetween(a, b)
      // Près de l'horizon, un pixel vaut des dizaines de kilomètres : on n'y suit pas le pointeur.
      const view = Cartesian3.distance(ray.origin, held.point)
      if (angle < 1e-10 || Cartesian3.distance(ray.origin, now) > view * 4) return
      const turn = Matrix3.fromQuaternion(Quaternion.fromAxisAngle(Cartesian3.cross(a, b, new Cartesian3()), angle))
      const centre = Matrix3.multiplyByVector(turn, Cartesian3.fromDegrees(held.lon, held.lat), new Cartesian3())
      const g = Cartographic.fromCartesian(centre)
      if (!g || Math.abs(g.latitude) > 1.5) return
      held.moved = true;
      [held.item.lon, held.item.lat] = degrees(g)
      this.#place(held.item)
    })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, release)
  }

  // --- À chaque image ----------------------------------------------------------

  update(dt) {
    if (!this.items.length) return
    const { camera, context } = this.scene
    const sun = context.uniformState.sunDirectionWC
    for (const item of this.items) {
      if (!item.model) continue
      if (item.goal) {
        const t = 1 - Math.exp(-dt * 5)
        const dLon = ((item.goal.lon - item.lon + 540) % 360) - 180
        item.lon += dLon * t
        item.lat += (item.goal.lat - item.lat) * t
        if (distance(item.lon, item.lat, item.goal.lon, item.goal.lat) < Math.max(0.2, item.radius * 1e-5)) {
          Object.assign(item, item.goal)
          item.goal = null
        }
        this.#place(item)
      } else if (Math.abs(this.#base(item) - item.base) > 0.5) this.#place(item)
      if (item.ready && item.grow < 1) {
        item.grow = Math.min(1, item.grow + dt / 1.3)
        item.shader.setUniform('u_grow', smoothstep(0, 1, item.grow))
      }
      item.shader.setUniform('u_sun', localSun(item.frame, sun, (item.sun ??= new Cartesian3())))
      // Un pays flotte au-dessus du relief : en dessous, il boucherait le ciel.
      item.shown = item.type !== 'country' || camera.positionCartographic.height > (item.base + item.top) * 2
      item.model.show = item.shown
      if (item.border) item.border.show = item.shown && item.grow === 1
    }
  }

  /** Règles graduées et étiquettes, recalculées selon l'endroit d'où l'on regarde. */
  draw() {
    const pixel = new Cartesian2()
    const { camera, canvas } = this.scene
    const boxes = []
    for (const item of [...this.items].sort((a, b) => this.value(b) - this.value(a))) {
      const live = item.ready && item.shown && item.grow === 1 && !this.bird.active
      const tall = this.#tall(item)
      if (item.type !== 'country') this.#ruler(item, tall, live)
      let seen = false
      if (live) {
        const up = item.type === 'country' ? item.top : item.high
        const head = Matrix4.multiplyByPoint(item.frame, new Cartesian3(0, 0, up), new Cartesian3())
        const eye = camera.positionWC
        const over = Cartesian3.dot(Cartesian3.normalize(head, new Cartesian3()), Cartesian3.normalize(Cartesian3.subtract(eye, head, new Cartesian3()), new Cartesian3()))
        seen = (item.type !== 'country' || over > 0.05) && Boolean(SceneTransforms.worldToWindowCoordinates(this.scene, head, pixel))
        const far = Cartesian3.distance(eye, head)
        // De très loin, une montagne n'est plus qu'un point : son étiquette s'efface.
        seen &&= item.type === 'country' || far < Math.max(40000, item.radius * 60)
      }
      let y = pixel.y - 10
      const half = 12 + Math.max(item.name.length * 5.4, 44)
      if (seen) {
        seen = pixel.x > 10 && pixel.x < canvas.clientWidth - 10 && pixel.y > 40 && pixel.y < canvas.clientHeight - 60
        // Deux étiquettes ne se recouvrent jamais : la plus petite monte d'un cran.
        for (let i = 0; i < 6; i++) {
          if (!boxes.some((b) => Math.abs(b.x - pixel.x) < b.half + half && Math.abs(b.y - y) < 50)) break
          y -= 52
        }
      }
      item.node.hidden = !seen
      if (!seen) continue
      boxes.push({ x: pixel.x, y, half })
      const text = this.text(item)
      if (item.node.lastChild.textContent !== text) item.node.lastChild.textContent = text
      item.node.style.transform = `translate(${pixel.x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`
    }
  }

  #ruler(item, tall, live) {
    if (!item.lines) {
      item.lines = []
      const step = tickStep(item.height)
      for (let i = 0; i < 2 + Math.floor(item.height / step); i++) item.lines.push(this.#rulers.add({ width: i ? 2.6 : 3.4, material: line(0.9) }))
      item.step = step
    }
    for (const l of item.lines) l.show = live
    if (!live) return
    // La règle se dresse au bord gauche de l'élément, vu d'où l'on est.
    const r = Matrix4.multiplyByPointAsVector(item.inverse, this.scene.camera.rightWC, new Cartesian3())
    const l = Math.hypot(r.x, r.y) || 1
    const [x, y] = [-r.x / l, -r.y / l]
    const side = item.reach ?? item.radius
    const foot = item.type === 'relief' && !this.fromSea ? item.low : 0
    const at = (d, z) => Matrix4.multiplyByPoint(item.frame, new Cartesian3(x * d, y * d, z), new Cartesian3())
    const edge = side * 1.05
    item.lines.forEach((ln, i) => {
      if (!i) ln.positions = [at(edge, foot), at(edge, foot + tall)]
      else if (i === 1) ln.positions = [at(edge, foot + tall), at(edge + side * 0.09, foot + tall)]
      else {
        const z = (i - 1) * item.step
        ln.show = z < tall
        ln.positions = [at(edge, foot + z), at(edge + side * (z % (item.step * 5) ? 0.035 : 0.06), foot + z)]
      }
    })
  }
}
