// La caméra : un seul mouvement continu, de l'orbite jusqu'aux toits.
import {
  Cartesian2, Cartesian3, Cartographic, Ellipsoid, IntersectionTests, Math as CMath, Matrix3,
  Matrix4, Quaternion, Ray, Transforms, CameraEventType,
} from 'cesium'
import { Flight, Pace, spring, STILL } from './flight.js'
import { clamp, lerp, smoothstep } from './geo.js'
import { MARGIN } from './surface.js'
import { groundPool } from './workers.js'

const HALF = Math.PI / 2
const MIN_RANGE = 160
const MAX_RANGE = 26000000
/** Vue du monde : toute la Terre, le nord en haut. */
export const HOME = { lat: 24, range: 15500000 }
/** Marge visée en voyage au-dessus du sol et des toits affichés, et avances auxquelles on les sonde (s). */
const AIR = 4
const AHEAD = [0.25, 0.5, 0.9]

/** Inclinaison naturelle selon la distance : à la verticale depuis l'espace, rasante près des toits. */
export const naturalPitch = (range) =>
  -CMath.toRadians(lerp(30, 90, smoothstep(Math.log(1400), Math.log(60000), Math.log(Math.max(range, 1)))))

export class Rig {
  flying = false
  circling = false
  idle = 0
  enabled = true
  onInput = () => {}
  #pending = 0
  #cursor = null
  #tween = null
  #landing = false
  #steady = 0
  #trip = null
  #rate = 0
  #spin = 0
  #drift = 0
  /** Décalage vertical en cours d'amortissement : relief à franchir, ou altitude d'arrivée connue tard. */
  #lift = null
  /** Élan d'un voyage interrompu par un geste. */
  #coast = null
  #clock = 0
  #past = []

  constructor(globe, surface) {
    this.scene = globe.scene
    this.camera = globe.scene.camera
    this.canvas = globe.scene.canvas
    this.surface = surface
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches

    const c = this.scene.screenSpaceCameraController
    c.zoomEventTypes = [CameraEventType.PINCH]
    c.rotateEventTypes = CameraEventType.LEFT_DRAG
    // Clic droit, molette enfoncée ou Ctrl : voir #orbitDrag, qui sait s'arrêter au sol et aux façades.
    c.tiltEventTypes = CameraEventType.PINCH
    c.lookEventTypes = undefined
    c.minimumZoomDistance = 40
    c.maximumZoomDistance = MAX_RANGE
    c.inertiaSpin = 0.93
    // On gère nous-mêmes le sol : Cesium réagit au relief grossier du début de chargement et dévie la vue.
    c.enableCollisionDetection = false

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault()
      if (!this.enabled) return
      this.touch()
      // Le pincement d'un pavé tactile arrive comme une molette avec Ctrl, en tout petits pas.
      const lines = e.ctrlKey ? 5 : e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1
      this.#pending = clamp(this.#pending + clamp((e.deltaY * lines) / 100, -2, 2) * 0.3, -2.4, 2.4)
      this.#cursor = new Cartesian2(e.offsetX, e.offsetY)
    }, { passive: false })
    this.canvas.addEventListener('pointerdown', () => {
      this.touch()
      this.#halt()
    })
    this.canvas.addEventListener('dblclick', (e) => {
      if (!this.enabled) return
      this.zoomBy(-1.5)
      this.#cursor = new Cartesian2(e.offsetX, e.offsetY)
    })
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault())
    this.#orbitDrag()
    // Juste avant chaque image, après tous les mouvements : la caméra ne s'affiche jamais à un endroit interdit.
    this.scene.preRender.addEventListener(() => {
      this.#guard()
      this.#remember()
    })
  }

  /** Arrêt net : la main vient de saisir la Terre. */
  #halt() {
    this.#pending = this.#rate = this.#spin = this.#drift = 0
    this.#coast = null
  }

  /** Garde les dernières positions affichées : la vitesse réelle s'en déduit, quelle qu'en soit la cause. */
  #remember() {
    const spare = this.#past.length > 5 ? this.#past.shift() : { eye: new Cartesian3(), dir: new Cartesian3(), up: new Cartesian3() }
    spare.at = this.#clock
    Cartesian3.clone(this.camera.positionWC, spare.eye)
    Cartesian3.clone(this.camera.directionWC, spare.dir)
    Cartesian3.clone(this.camera.upWC, spare.up)
    this.#past.push(spare)
  }

  /** Mouvement de la caméra ces derniers instants, en distances de vue par seconde (voir flight.js). */
  #speed(view) {
    const now = this.#past.at(-1)
    const then = now && this.#past.findLast((p) => now.at - p.at > 0.015)
    if (!then || now.at - then.at > 0.25) return STILL
    const dt = now.at - then.at
    const inv = Matrix4.inverseTransformation(Transforms.eastNorthUpToFixedFrame(view.target), new Matrix4())
    const before = Cartesian3.multiplyByScalar(then.dir, view.range, new Cartesian3())
    Cartesian3.add(before, then.eye, before)
    const d = Matrix4.multiplyByPoint(inv, before, new Cartesian3())
    const a = this.#angles(inv, then.dir, then.up, view.steep)
    const k = -1 / view.range / dt
    return {
      east: d.x * k, north: d.y * k, up: d.z * k,
      heading: CMath.negativePiToPi(view.heading - a.heading) / dt, pitch: (view.pitch - a.pitch) / dt,
    }
  }

  #angles(inv, dir, up, steep) {
    const d = Matrix4.multiplyByPointAsVector(inv, dir, new Cartesian3())
    const u = Matrix4.multiplyByPointAsVector(inv, up, new Cartesian3())
    steep ??= Math.abs(d.z) > 0.9995
    return { steep, heading: steep ? Math.atan2(u.x, u.y) : Math.atan2(d.x, d.y), pitch: Math.asin(clamp(d.z, -1, 1)) }
  }

  #orbitDrag() {
    let grab = null
    this.canvas.addEventListener('pointerdown', (e) => {
      const turn = e.button === 2 || e.button === 1 || (e.button === 0 && e.ctrlKey)
      if (!turn || !this.enabled || e.pointerType === 'touch') return
      e.preventDefault()
      this.canvas.setPointerCapture(e.pointerId)
      this.scene.screenSpaceCameraController.enableInputs = false
      grab = { id: e.pointerId, x: e.clientX, y: e.clientY, view: this.look() }
      document.body.classList.add('turning')
    })
    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== grab?.id) return
      this.idle = 0
      const { view } = grab
      const heading = view.heading + (e.clientX - grab.x) * 0.0055
      const wanted = view.pitch - (e.clientY - grab.y) * 0.0045
      const pitch = this.#lowestPitch({ ...view, heading }, clamp(wanted, -HALF, -0.035))
      this.place({ ...view, heading, pitch })
      // Au contact du sol ou d'un toit, le geste repart de là : pas de zone morte au retour.
      if (pitch < wanted - 0.02) {
        grab.y = e.clientY
        grab.view = { ...view, pitch, heading }
        grab.x = e.clientX
      }
    })
    const release = (e) => {
      if (e.pointerId !== grab?.id) return
      grab = null
      this.scene.screenSpaceCameraController.enableInputs = this.enabled
      document.body.classList.remove('turning')
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) this.canvas.addEventListener(type, release)
  }

  /** Redresse l'inclinaison demandée jusqu'à ce que la caméra soit au-dessus du sol et des toits. */
  #lowestPitch(view, pitch) {
    for (let p = pitch; p > -HALF; p -= 0.02) {
      const c = Cartographic.fromCartesian(this.pose({ ...view, pitch: p }).destination)
      if (c.height >= this.surface.floorAt(c)) return p
    }
    return -HALF
  }

  #safe = null

  #guard() {
    const c = this.camera.positionCartographic
    if (!c || c.height > 15000) {
      this.#safe = null
      return
    }
    // Pendant un chargement après un saut, le relief grossier n'est pas fiable : seul le niveau 0 compte.
    if (this.#landing) this.#steady = this.surface.settled ? this.#steady + 1 : 0
    if (this.#landing && this.#steady > 25) {
      this.#landing = false
      this.#safe = null
    }
    const floor = this.#landing ? MARGIN : this.surface.floorAt(c)
    const missing = floor - c.height
    if (missing > 0) {
      // Une façade : on reste du bon côté. Si c'est le sol qui vient de monter en s'affinant, on monte avec lui.
      if (missing > 14 && this.#safe && !this.flying && this.surface.floorAt(this.#safe.at) <= this.#safe.at.height) {
        this.camera.setView(this.#safe)
        this.#pending = this.#rate = 0
        return
      }
      this.camera.setView({
        destination: Cartesian3.fromRadians(c.longitude, c.latitude, floor),
        orientation: { direction: Cartesian3.clone(this.camera.directionWC), up: Cartesian3.clone(this.camera.upWC) },
      })
    }
    this.#safe = {
      at: Cartographic.clone(this.camera.positionCartographic),
      destination: Cartesian3.clone(this.camera.positionWC),
      orientation: { direction: Cartesian3.clone(this.camera.directionWC), up: Cartesian3.clone(this.camera.upWC) },
    }
  }

  /** Toute action du visiteur interrompt les mouvements automatiques. */
  touch() {
    // Interrompu en plein vol, le voyage glisse encore un instant au lieu de se figer.
    if (this.#trip) this.#coast = this.#speed(this.look())
    this.idle = 0
    this.circling = false
    this.#tween = null
    this.#lift = null
    this.flying = false
    this.#trip?.done(false)
    this.#trip = null
    this.onInput()
  }

  get height() {
    return this.camera.positionCartographic.height
  }

  get heading() {
    return this.camera.heading
  }

  /** Point du sol visé par le centre de l'écran ; à défaut, un point fictif dans l'axe du regard. */
  look() {
    const mid = new Cartesian2(this.canvas.clientWidth / 2, this.canvas.clientHeight / 2)
    const hit = this.pick(mid)
    const eye = this.camera.positionWC
    const reach = this.height < 300000 ? Math.max(400, this.height * 6) : Infinity
    let target = hit
    if (!hit && this.height > 300000) target = Ellipsoid.WGS84.scaleToGeodeticSurface(eye)
    else if (!hit || Cartesian3.distance(hit, eye) > reach) {
      const ahead = Cartesian3.multiplyByScalar(this.camera.directionWC, Math.max(400, this.height * 3), new Cartesian3())
      target = Cartesian3.add(eye, ahead, ahead)
    }
    const frame = Transforms.eastNorthUpToFixedFrame(target)
    const inv = Matrix4.inverseTransformation(frame, new Matrix4())
    return {
      target,
      ...this.#angles(inv, this.camera.directionWC, this.camera.upWC),
      range: Cartesian3.distance(target, this.camera.positionWC),
    }
  }

  pick(pixel) {
    const ray = this.camera.getPickRay(pixel)
    if (!ray) return undefined
    const hit = this.surface.pick(ray)
    if (hit) return hit
    // Tuiles pas encore chargées : on vise la surface théorique de la Terre.
    const sea = IntersectionTests.rayEllipsoid(ray, Ellipsoid.WGS84)
    return sea && sea.start > 0 ? Ray.getPoint(ray, sea.start) : undefined
  }

  pose({ target, heading, pitch, range }) {
    const frame = Transforms.eastNorthUpToFixedFrame(target)
    const p = clamp(pitch, -HALF, 0.6)
    const dir = new Cartesian3(Math.sin(heading) * Math.cos(p), Math.cos(heading) * Math.cos(p), Math.sin(p))
    const up = new Cartesian3(-Math.sin(p) * Math.sin(heading), -Math.sin(p) * Math.cos(heading), Math.cos(p))
    const offset = Cartesian3.multiplyByScalar(dir, -range, new Cartesian3())
    return {
      destination: Matrix4.multiplyByPoint(frame, offset, new Cartesian3()),
      orientation: {
        direction: Matrix4.multiplyByPointAsVector(frame, dir, new Cartesian3()),
        up: Matrix4.multiplyByPointAsVector(frame, up, new Cartesian3()),
      },
    }
  }

  place(view) {
    this.camera.setView(this.pose(view))
  }

  /** Place la caméra d'un coup et annule tout mouvement encore en cours. */
  jump(view) {
    this.touch()
    this.#halt()
    this.#past.length = 0
    this.#cursor = null
    this.#safe = null
    this.#landing = true
    this.#steady = 0
    this.place(view)
  }

  zoomBy(log) {
    this.touch()
    this.#cursor = null
    this.#pending = clamp(this.#pending + log, -3, 3)
  }

  /** Amène la caméra à une altitude donnée sans changer de lieu. */
  zoomTo(height) {
    this.idle = 0
    this.circling = false
    this.#cursor = null
    this.#pending = clamp(Math.log(height / Math.max(30, this.surface.clearance())), -12, 12)
  }

  #zoom(dt) {
    if (Math.abs(this.#pending) < 0.0005 && Math.abs(this.#rate) < 0.004) {
      this.#pending = this.#rate = 0
      return
    }
    // La vitesse s'installe en quelques images, et reste bornée quand on part de très loin.
    const change = (clamp(this.#pending * 7, -7, 7) - this.#rate) * (1 - Math.exp(-dt * 30))
    this.#rate += change * this.#rate < 0 ? change : clamp(change, -dt * 30, dt * 30)
    let step = this.#rate * dt
    if (step * this.#pending > 0 && Math.abs(step) > Math.abs(this.#pending)) step = this.#pending
    this.#pending -= step
    const view = this.look()
    const held = this.#cursor && this.pick(this.#cursor)
    const range = clamp(view.range * Math.exp(step), MIN_RANGE, MAX_RANGE)
    const pitch = step < 0
      ? view.pitch + naturalPitch(range) - naturalPitch(view.range)
      : lerp(view.pitch, Math.min(view.pitch, naturalPitch(range)), 1 - Math.exp(-step * 2.5))
    const next = { ...view, range, pitch: clamp(pitch, -HALF, Math.max(view.pitch, -0.16)) }
    this.place(next)

    // Le point sous le curseur reste sous le curseur.
    if (!held) return
    const k = Cartesian3.magnitude(held) / Cartesian3.magnitude(Ellipsoid.WGS84.scaleToGeodeticSurface(held))
    const shell = new Ellipsoid(6378137 * k, 6378137 * k, 6356752.314 * k)
    const ray = this.camera.getPickRay(this.#cursor)
    const hit = ray && IntersectionTests.rayEllipsoid(ray, shell)
    if (!hit) return
    const now = Cartesian3.normalize(
      Cartesian3.add(ray.origin, Cartesian3.multiplyByScalar(ray.direction, Math.max(0, hit.start), new Cartesian3()), new Cartesian3()),
      new Cartesian3(),
    )
    const was = Cartesian3.normalize(held, new Cartesian3())
    const angle = Cartesian3.angleBetween(now, was)
    if (angle < 1e-10 || angle > 0.5) return
    const axis = Cartesian3.cross(now, was, new Cartesian3())
    const turn = Matrix3.fromQuaternion(Quaternion.fromAxisAngle(axis, angle))
    next.target = Matrix3.multiplyByVector(turn, next.target, new Cartesian3())
    const lat = Cartographic.fromCartesian(next.target).latitude
    if (Math.abs(lat) < 1.48) this.place(next)
  }

  tweenTo(change, seconds = 0.9) {
    this.touch()
    const from = this.look()
    let dh = (change.heading ?? from.heading) - from.heading
    dh = CMath.negativePiToPi(dh)
    const dp = (change.pitch ?? from.pitch) - from.pitch
    this.#tween = { from, dh, dp, t: 0, seconds, spin: this.#spin * seconds }
    this.#spin = 0
  }

  toggleTilt() {
    const { pitch } = this.look()
    this.tweenTo({ pitch: pitch < -1.25 ? -0.56 : -HALF })
  }

  circle(on = !this.circling) {
    this.touch()
    this.circling = on
  }

  update(dt) {
    dt = Math.min(dt, 0.05)
    if (this.#trip) {
      this.#travel()
      return
    }
    this.#clock += dt
    if (!this.enabled) {
      this.#halt()
      this.#lift = null
      return
    }
    if (this.#lift) this.#settle(dt)
    if (this.#coast) this.#glide(dt)
    if (this.#tween) {
      const w = this.#tween
      w.t = Math.min(1, w.t + dt / w.seconds)
      const e = w.t * w.t * (3 - 2 * w.t)
      this.place({ ...w.from, heading: w.from.heading + w.dh * e + w.spin * w.t * (1 - w.t) ** 2, pitch: w.from.pitch + w.dp * e })
      if (w.t === 1) this.#tween = null
      return
    }
    this.#zoom(dt)
    this.idle += dt
    // Les rotations lentes s'installent et s'éteignent peu à peu.
    this.#spin += ((this.circling ? 0.045 : 0) - this.#spin) * (1 - Math.exp(-dt * 1.4))
    if (this.circling || this.#spin > 0.0005) {
      const view = this.look()
      this.place({ ...view, heading: view.heading + dt * this.#spin })
    } else this.#spin = 0
    // La planète tourne tant que personne n'y touche.
    const turn = !this.circling && this.idle > 2.5 && this.height > 7000000 && !this.calm
      ? 0.035 * smoothstep(7000000, 10000000, this.height) * smoothstep(2.5, 5, this.idle) : 0
    this.#drift = turn || (this.#drift > 0.0002 ? this.#drift * Math.exp(-dt * 5) : 0)
    if (this.#drift) this.camera.rotate(Cartesian3.UNIT_Z, this.#drift * dt)
  }

  /** Élan restant après un voyage interrompu : il s'éteint en une demi-seconde. */
  #glide(dt) {
    const s = this.#coast
    const view = this.look()
    const k = view.range * dt
    const frame = Transforms.eastNorthUpToFixedFrame(view.target)
    const target = Matrix4.multiplyByPoint(frame, new Cartesian3(s.east * k, s.north * k, s.up * k), new Cartesian3())
    this.place({ ...view, target, heading: view.heading + s.heading * dt, pitch: Math.min(view.pitch + s.pitch * dt, Math.max(view.pitch, -0.05)) })
    const fade = Math.exp(-dt * 8)
    for (const key in STILL) s[key] *= fade
    if (Math.hypot(s.east, s.north, s.up, s.heading, s.pitch) < 0.01) this.#coast = null
  }

  /** `rise` : hauteur visée au-dessus du sol. */
  #viewAt({ lon, lat, heading = 20, pitch = -30, range = 2300, rise = 0 }, ground) {
    return {
      target: Cartesian3.fromDegrees(lon, lat, ground + rise + this.surface.offset(lon, lat)),
      heading: CMath.toRadians(heading),
      pitch: CMath.toRadians(pitch),
      range,
    }
  }

  /** Altitude où se poser : le sol, ou le relief posé dessus, sauf si `bare` demande le sol nu. */
  async #groundAt({ lon, lat, bare }) {
    const [h] = await groundPool.run('heights', { points: [[lon, lat]] }).catch(() => [0])
    const top = bare ? null : this.surface.pieces?.topAt(Cartographic.fromDegrees(lon, lat))
    return Math.max(h, (top ?? 0) - this.surface.offset(lon, lat))
  }

  /** Vue d'un lieu, posée sur son altitude réelle. */
  async viewOf(place) {
    return this.#viewAt(place, await this.#groundAt(place))
  }

  /**
   * Voyage vers un lieu : 4 à 5 secondes au loin, où la Terre tourne et grossit vers la destination ; deux à
   * trois d'une rue à l'autre. Il prolonge le mouvement en cours, même si l'on change d'avis en plein vol.
   * Renvoie true si le voyage est allé au bout.
   */
  flyTo(place, { circle = true } = {}) {
    const here = this.look()
    const speed = this.calm ? STILL : this.#speed(here)
    this.touch()
    this.#halt()
    this.flying = true
    this.#landing = false
    this.#steady = 0
    this.#safe = null
    // On part tout de suite ; l'altitude exacte de l'arrivée est corrigée dès qu'elle est connue.
    const to = this.#viewAt(place, this.scene.globe.getHeight(Cartographic.fromDegrees(place.lon, place.lat)) ?? place.h ?? 0)
    const flat = ({ target, heading, pitch, range }) => {
      const c = Cartographic.fromCartesian(target)
      return { lon: c.longitude, lat: c.latitude, h: c.height, heading, pitch, range }
    }
    return new Promise((done) => {
      const flight = new Flight(flat(here), flat(to), speed, this.calm ? 1.2 : undefined)
      const lift = { x: 0, v: 0, flight, known: false, need: AHEAD.map(() => 0), turn: 0 }
      this.#lift = lift
      this.#trip = { flight, circle, done, t: 0, pace: new Pace(), last: performance.now() }
      this.#groundAt(place).then((ground) => {
        lift.known = true
        if (this.#lift !== lift) return
        // La trajectoire vise aussitôt la bonne altitude ; l'écart déjà parcouru s'amortit sans se voir.
        const gain = flat(this.#viewAt(place, ground)).h - flight.to.h
        flight.to.h += gain
        const t = this.#trip?.t ?? flight.seconds
        lift.x -= gain * flight.progress(t)
        lift.v -= gain * (flight.progress(t + 0.005) - flight.progress(t - 0.005)) * 100
      })
    })
  }

  /** Retour à la vue du monde : au-dessus du même méridien, le nord en haut, et la Terre se remet à tourner. */
  async goHome() {
    const lon = CMath.toDegrees(Cartographic.fromCartesian(this.look().target).longitude)
    const arrived = await this.flyTo({ lon, lat: HOME.lat, h: 0, heading: 0, pitch: -90, range: HOME.range, bare: true }, { circle: false })
    if (arrived) this.idle = 2.5
  }

  /** Décalage vertical qu'il faut au moins ajouter à cette position pour passer au-dessus du sol et des toits. */
  #need(c) {
    return c.height > 12000 ? -Infinity : this.surface.floorAt(c) + 0.1 - c.height
  }

  #travel() {
    const k = this.#trip
    const now = performance.now()
    const dt = k.pace.step((now - k.last) / 1000)
    k.last = now
    this.#clock += dt
    k.t = Math.min(k.flight.seconds, k.t + dt)
    const at = (t) => {
      const v = k.flight.at(Math.min(t, k.flight.seconds))
      return { ...v, range: Math.min(v.range, MAX_RANGE), target: Cartesian3.fromRadians(v.lon, v.lat, v.h) }
    }
    const view = at(k.t)
    // On sonde tour à tour un peu plus loin sur la route, pour prendre de la hauteur à temps et en douceur.
    const l = this.#lift
    const i = l.turn++ % AHEAD.length
    const eye = (v) => Cartographic.fromCartesian(this.pose(v).destination)
    if (view.range < 60000) l.need[i] = this.#need(eye(at(k.t + AHEAD[i])))
    const least = this.#need(eye(view))
    this.#raise(l, Math.max(0, AIR + Math.max(least, ...l.need)), least, dt)
    this.place({ ...view, target: Cartesian3.fromRadians(view.lon, view.lat, view.h + l.x) })
    if (k.t < k.flight.seconds) return
    this.#trip = null
    this.flying = false
    this.#safe = null
    this.idle = 0
    this.circling = k.circle && !this.calm
    k.done(true)
  }

  #raise(l, goal, least, dt) {
    spring(l, goal, goal > l.x ? 7 : 3, dt)
    if (l.x < least) {
      l.x = least
      l.v = Math.max(l.v, 0)
    }
  }

  /** Après l'arrivée : finit d'amortir le décalage vertical, tant que le relief se précise. */
  #settle(dt) {
    const l = this.#lift
    const c = this.camera.positionCartographic
    const before = l.x
    this.#steady = this.surface.settled ? this.#steady + 1 : 0
    const least = this.#need(new Cartographic(c.longitude, c.latitude, c.height - l.x))
    const goal = Math.max(0, least)
    this.#raise(l, goal, least, dt)
    if (Math.abs(l.x - before) > 0.001) {
      this.camera.setView({
        destination: Cartesian3.fromRadians(c.longitude, c.latitude, c.height + l.x - before),
        orientation: { direction: Cartesian3.clone(this.camera.directionWC), up: Cartesian3.clone(this.camera.upWC) },
      })
    }
    if (l.known && this.#steady > 25 && Math.abs(l.x - goal) < 0.05 && Math.abs(l.v) < 0.05) this.#lift = null
  }
}
