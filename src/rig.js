// La caméra : un seul mouvement continu, de l'orbite jusqu'aux toits.
import {
  Cartesian2, Cartesian3, Cartographic, Ellipsoid, IntersectionTests, Math as CMath, Matrix3,
  Matrix4, Quaternion, Ray, Transforms, CameraEventType,
} from 'cesium'
import { ease, flightPitch, flightTime, zoomPath } from './flight.js'
import { clamp, lerp, smoothstep } from './geo.js'
import { MARGIN } from './surface.js'
import { groundPool } from './workers.js'

const HALF = Math.PI / 2
const MIN_RANGE = 160
const MAX_RANGE = 26000000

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
      this.#pending = 0
      this.touch()
    })
    this.canvas.addEventListener('dblclick', (e) => {
      if (!this.enabled) return
      this.zoomBy(-1.5)
      this.#cursor = new Cartesian2(e.offsetX, e.offsetY)
    })
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault())
    this.#orbitDrag()
    // Juste avant chaque image, après tous les mouvements : la caméra ne s'affiche jamais à un endroit interdit.
    this.scene.preRender.addEventListener(() => this.#guard())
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
      if (missing > 14 && this.#safe && !this.flying) {
        // Une façade : on reste du bon côté.
        this.camera.setView(this.#safe)
        this.#pending = 0
        return
      }
      this.camera.setView({
        destination: Cartesian3.fromRadians(c.longitude, c.latitude, floor),
        orientation: { direction: Cartesian3.clone(this.camera.directionWC), up: Cartesian3.clone(this.camera.upWC) },
      })
    }
    this.#safe = {
      destination: Cartesian3.clone(this.camera.positionWC),
      orientation: { direction: Cartesian3.clone(this.camera.directionWC), up: Cartesian3.clone(this.camera.upWC) },
    }
  }

  /** Toute action du visiteur interrompt les mouvements automatiques. */
  touch() {
    this.idle = 0
    this.circling = false
    this.#tween = null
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
    const d = Matrix4.multiplyByPointAsVector(inv, this.camera.directionWC, new Cartesian3())
    const u = Matrix4.multiplyByPointAsVector(inv, this.camera.upWC, new Cartesian3())
    const steep = Math.abs(d.z) > 0.9995
    return {
      target,
      heading: steep ? Math.atan2(u.x, u.y) : Math.atan2(d.x, d.y),
      pitch: Math.asin(clamp(d.z, -1, 1)),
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
    const p = clamp(pitch, -HALF, -0.02)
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
    this.#pending = 0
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
    if (Math.abs(this.#pending) < 0.0005) {
      this.#pending = 0
      return
    }
    const step = this.#pending * (1 - Math.exp(-dt * 7))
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
    this.#tween = { from, dh, dp, t: 0, seconds }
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
    if (this.#trip) this.#travel()
    if (!this.enabled || this.flying) return
    if (this.#tween) {
      const w = this.#tween
      w.t = Math.min(1, w.t + dt / w.seconds)
      const e = w.t * w.t * (3 - 2 * w.t)
      this.place({ ...w.from, heading: w.from.heading + w.dh * e, pitch: w.from.pitch + w.dp * e })
      if (w.t === 1) this.#tween = null
      return
    }
    this.#zoom(dt)
    this.idle += dt
    if (this.circling) {
      const view = this.look()
      this.place({ ...view, heading: view.heading + dt * 0.045 })
    } else if (this.idle > 2.5 && this.height > 7000000 && !this.calm) {
      // La planète tourne tant que personne n'y touche.
      const speed = 0.035 * smoothstep(7000000, 10000000, this.height) * smoothstep(2.5, 5, this.idle)
      this.camera.rotate(Cartesian3.UNIT_Z, speed * dt)
    }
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
   * Voyage vers un lieu en 4 à 5 secondes : la Terre tourne et grossit vers la destination.
   * Renvoie true si le voyage est allé au bout.
   */
  flyTo(place, { circle = true } = {}) {
    this.touch()
    this.#pending = 0
    this.flying = true
    this.#landing = true
    this.#steady = 0
    this.#safe = null
    // On part tout de suite ; l'altitude exacte de l'arrivée est corrigée dès qu'elle est connue.
    const view = this.#viewAt(place, 0)
    const from = this.look()
    const a = Cartesian3.normalize(from.target, new Cartesian3())
    const b = Cartesian3.normalize(view.target, new Cartesian3())
    const angle = Cartesian3.angleBetween(a, b)
    const path = zoomPath(angle * 6371000, from.range, view.range)
    return new Promise((done) => {
      const trip = {
        path, from, to: view, a, b, angle, circle, done, started: performance.now(),
        turn: CMath.negativePiToPi(view.heading - from.heading),
        seconds: this.calm ? 1.2 : flightTime(path.length),
        low: Cartographic.fromCartesian(from.target)?.height ?? 0,
        high: 0,
      }
      this.#trip = trip
      this.#groundAt(place).then((ground) => {
        trip.to = this.#viewAt(place, ground)
        trip.high = Cartographic.fromCartesian(trip.to.target).height
      })
    })
  }

  #travel() {
    const k = this.#trip
    const t = Math.min(1, (performance.now() - k.started) / 1000 / k.seconds)
    const e = ease(t)
    const { u, w } = k.path.at(k.path.length * e)
    // Point visé, le long du plus court chemin sur la sphère.
    const s = Math.sin(k.angle)
    const [p, q] = s < 1e-7 ? [1 - u, u] : [Math.sin((1 - u) * k.angle) / s, Math.sin(u * k.angle) / s]
    const g = Cartographic.fromCartesian(new Cartesian3(
      (k.a.x * p + k.b.x * q) * 6371000, (k.a.y * p + k.b.y * q) * 6371000, (k.a.z * p + k.b.z * q) * 6371000))
    const goal = t === 1 ? k.to.target : Cartesian3.fromRadians(g.longitude, g.latitude, lerp(k.low, k.high, e))
    this.place(t === 1 ? k.to : {
      target: goal,
      heading: k.from.heading + k.turn * smoothstep(0.25, 1, e),
      pitch: flightPitch(w, e, k.from, k.to),
      range: Math.min(w, MAX_RANGE),
    })
    if (t < 1) return
    this.#trip = null
    this.flying = false
    this.#safe = null
    this.idle = 0
    this.circling = k.circle && !this.calm
    k.done(true)
  }
}
