// Le vol d'oiseau : la souris donne la direction, le relief est évité automatiquement.
import { Cartesian3, Cartographic, Math as CMath, Matrix4, Transforms } from 'cesium'
import { clamp, lerp, smoothstep } from './geo.js'

const KEYS = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ShiftLeft: 'fast', ShiftRight: 'fast', Space: 'fast',
}

export class Bird {
  active = false
  speed = 0
  onChange = () => {}
  #held = new Set()
  #aim = { x: 0, y: 0 }
  #turn = 0
  #climb = 0
  #bank = 0
  #roll = 0
  #widen = 0
  #boost = 0
  #pace = 1
  #time = 0
  #floor = 0
  #fov = 0

  constructor(rig, surface) {
    this.rig = rig
    this.surface = surface
    this.scene = rig.scene
    this.camera = rig.camera
    const { canvas } = rig

    addEventListener('keydown', (e) => {
      if (!this.active || e.target.closest?.('input')) return
      if (e.code === 'Escape') this.stop()
      if (!KEYS[e.code]) return
      e.preventDefault()
      this.#held.add(KEYS[e.code])
    })
    addEventListener('keyup', (e) => this.#held.delete(KEYS[e.code]))
    addEventListener('blur', () => this.#held.clear())

    const aim = (e) => {
      const r = canvas.getBoundingClientRect()
      const soft = (v) => (Math.sign(v) * Math.max(0, Math.abs(v) - 0.08)) / 0.92
      this.#aim.x = soft(clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1))
      this.#aim.y = soft(clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1))
    }
    canvas.addEventListener('pointermove', (e) => this.active && aim(e))
    canvas.addEventListener('pointerleave', () => this.#level())
    canvas.addEventListener('pointerup', (e) => e.pointerType !== 'mouse' && this.#level())
    canvas.addEventListener('wheel', (e) => {
      if (this.active) this.#pace = clamp(this.#pace * Math.exp(-e.deltaY * 0.0012), 0.35, 4)
    }, { passive: true })
  }

  #level() {
    this.#aim.x = 0
    this.#aim.y = 0
  }

  async start() {
    if (this.active) return
    const view = this.rig.look()
    const c = Cartographic.fromCartesian(view.target)
    if (this.camera.positionCartographic.height - this.surface.topAt(this.camera.positionCartographic) > 900 || CMath.toDegrees(view.pitch) < -40) {
      const arrived = await this.rig.flyTo({
        lon: CMath.toDegrees(c.longitude),
        lat: CMath.toDegrees(c.latitude),
        heading: CMath.toDegrees(view.heading),
        pitch: -14,
        range: 1300,
      }, { circle: false })
      if (!arrived) return
    } else this.rig.touch()

    this.active = true
    this.rig.enabled = false
    this.rig.circling = false
    this.scene.screenSpaceCameraController.enableInputs = false
    this.position = Cartographic.clone(this.camera.positionCartographic)
    this.heading = this.camera.heading
    this.pitch = clamp(this.camera.pitch, -0.7, 0.3)
    this.#floor = this.surface.topAt(this.position)
    this.#fov ||= this.camera.frustum.fov
    this.#turn = this.#climb = this.#bank = this.#boost = 0
    this.#pace = 1
    this.#level()
    this.speed = 20
    this.onChange(true)
  }

  stop() {
    if (!this.active) return
    this.active = false
    this.#held.clear()
    this.scene.screenSpaceCameraController.enableInputs = true
    this.rig.enabled = true
    this.rig.idle = 0
    this.onChange(false)
  }

  #pose(roll) {
    this.camera.setView({
      destination: Cartesian3.fromRadians(this.position.longitude, this.position.latitude, this.position.height),
      orientation: { heading: this.heading, pitch: this.pitch, roll },
    })
  }

  update(dt) {
    if (!this.active) return this.#settle(dt)
    this.#time += dt
    const has = (k) => (this.#held.has(k) ? 1 : 0)
    const turn = clamp(this.#aim.x + has('right') - has('left'), -1, 1)
    const climb = clamp(-this.#aim.y + has('up') - has('down'), -1, 1)
    const ease = 1 - Math.exp(-dt * 2.6)
    this.#turn += (turn - this.#turn) * ease
    this.#climb += (climb - this.#climb) * ease
    this.#bank += (this.#turn * 0.62 - this.#bank) * (1 - Math.exp(-dt * 2.2))
    this.#boost += (has('fast') - this.#boost) * (1 - Math.exp(-dt * 1.8))

    const ground = this.surface.topAt(this.position)
    this.#floor += (ground - this.#floor) * (1 - Math.exp(-dt * (ground > this.#floor ? 6 : 1.2)))
    const above = this.position.height - this.#floor

    // Plus on vole haut, plus on va vite : le sol défile toujours à un rythme agréable.
    const cruise = clamp(above * 0.22, 42, 2600) * this.#pace * (1 + this.#boost * 3)
    this.speed += (cruise - this.speed) * (1 - Math.exp(-dt * 1.4))
    this.heading += this.#turn * 0.62 * dt

    let pitch = this.#climb * 0.62 - 0.05
    // Près du sol, l'oiseau redresse de lui-même.
    const near = 1 - smoothstep(50, 140, above)
    if (pitch < 0.1) pitch = lerp(pitch, 0.1, near)
    this.pitch += (pitch - this.pitch) * (1 - Math.exp(-dt * 2.4))

    const frame = Transforms.eastNorthUpToFixedFrame(
      Cartesian3.fromRadians(this.position.longitude, this.position.latitude, this.position.height))
    const run = this.speed * dt
    const step = new Cartesian3(
      Math.sin(this.heading) * Math.cos(this.pitch) * run,
      Math.cos(this.heading) * Math.cos(this.pitch) * run,
      Math.sin(this.pitch) * run,
    )
    this.#advance(frame, step, dt)
    this.position.height = clamp(this.position.height, this.#floor + 45, 60000)

    // Battement d'ailes : une respiration à peine perceptible.
    const calm = this.rig.calm ? 0 : 1
    const beat = Math.sin(this.#time * 2.1) * 0.0035 * calm
    this.#widen = this.#boost * 0.16 * calm
    this.camera.frustum.fov = this.#fov * (1 + this.#widen)
    this.#roll = this.#bank * (calm ? 1 : 0.2) + beat
    this.#pose(this.#roll)
  }

  /** Après l'atterrissage, l'horizon se redresse et le champ de vision se resserre en douceur. */
  #settle(dt) {
    if (!this.#fov) return
    const { camera } = this
    const keep = Math.exp(-dt * 5)
    this.#roll *= keep
    this.#widen *= keep
    const done = Math.abs(this.#roll) < 0.001 && Math.abs(this.#widen) < 0.001
    camera.frustum.fov = done ? this.#fov : this.#fov * (1 + this.#widen)
    // Un voyage replace la caméra bien droite à chaque image : on y ajoute ce qui reste de roulis.
    // Hors voyage, rien à faire à la verticale, où cap et roulis se confondent.
    if (this.rig.flying) camera.twistRight(done ? 0 : this.#roll)
    else if (camera.pitch > -1.2) camera.setView({ orientation: { heading: camera.heading, pitch: camera.pitch, roll: done ? 0 : this.#roll } })
    if (done) this.#fov = 0
  }

  /** Avance d'un pas. Devant une façade, l'oiseau glisse le long du mur au lieu de la traverser. */
  #advance(frame, step, dt) {
    const at = (x, y, z) => Cartographic.fromCartesian(Matrix4.multiplyByPoint(frame, new Cartesian3(x, y, z), new Cartesian3()))
    const floor = (x, y) => this.surface.floorAt(at(x, y, 0)) + 6
    const next = at(step.x, step.y, step.z)
    if (Math.abs(next.latitude) > 1.45) {
      this.heading += Math.PI
      return
    }
    // On regarde une seconde et demie plus loin pour prendre de la hauteur à temps.
    const look = Math.min(90, this.speed * 1.5) / Math.max(0.01, Math.hypot(step.x, step.y))
    const ahead = floor(step.x * look, step.y * look) - next.height
    if (ahead > 0 && ahead < 60) next.height += Math.min(ahead, 34 * dt)
    const over = floor(step.x, step.y) - next.height
    if (over <= 0) {
      this.position = next
      return
    }
    if (over < 4) {
      next.height += over
      this.position = next
      return
    }
    const r = 14
    const gx = floor(r, 0) - floor(-r, 0)
    const gy = floor(0, r) - floor(0, -r)
    const g = Math.hypot(gx, gy) || 1
    const into = Math.max(0, (step.x * gx + step.y * gy) / g)
    const [sx, sy] = [step.x - (gx / g) * into, step.y - (gy / g) * into]
    const slide = at(sx, sy, Math.max(step.z, 0) + 12 * dt)
    if (slide.height >= floor(sx, sy)) this.position = slide
    else this.position.height += 26 * dt
    const side = Math.sign(Math.sin(this.heading) * gy - Math.cos(this.heading) * gx) || 1
    this.heading += side * dt * 1.3
    this.speed = Math.max(24, this.speed * (1 - dt * 1.2))
  }

  get above() {
    return this.active ? this.position.height - this.#floor : 0
  }
}
