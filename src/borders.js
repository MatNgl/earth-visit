// Affiche les limites entre communes d'un trait léger, quand on regarde une ville d'assez loin.
import {
  ArcType, Cartesian3, Color, GeometryInstance, Material, Math as CMath, PolylineGeometry, PolylineMaterialAppearance,
  Primitive,
} from 'cesium'
import { inFrance } from './data/sources.js'
import { latToY, lonToX, smoothstep } from './geo.js'
import { waterPool } from './workers.js'

const LINE = Color.fromCssColorString('#fff1c4')
const HALO = Color.fromCssColorString('#0a1626')
const LOW = [450, 1000] // apparition progressive, en mètres au-dessus du sol
const HIGH = [38000, 60000]

const appearance = () => new PolylineMaterialAppearance({
  translucent: true,
  material: Material.fromType('PolylineOutline', { color: LINE.withAlpha(0), outlineColor: HALO.withAlpha(0), outlineWidth: 1.1 }),
})

export class Borders {
  enabled = true
  /** Commune française survolée, quand elle est connue. */
  commune = null
  #shown = null
  #key = ''
  #busy = false
  #since = 0
  #asked = ''

  constructor(scene, rig, surface) {
    Object.assign(this, { scene, rig, surface })
  }

  #drop() {
    if (this.#shown) this.scene.primitives.remove(this.#shown.primitive)
    this.#shown = null
    this.#key = ''
  }

  async #load(lon, lat, range) {
    const z = range > 14000 ? 11 : range > 5000 ? 12 : 13
    const key = `${z}/${Math.floor(lonToX(lon, z))}/${Math.floor(latToY(lat, z))}`
    if (key === this.#key || this.#busy) return
    this.#busy = true
    try {
      const lines = await waterPool.run('borders', { lon, lat, z, radius: 2 })
      if (!this.enabled) return
      const lift = this.surface.offset(lon, lat) + 5
      const instances = lines.map((flat) => {
        for (let i = 2; i < flat.length; i += 3) flat[i] += lift
        return new GeometryInstance({
          geometry: new PolylineGeometry({
            positions: Cartesian3.fromDegreesArrayHeights(flat), width: 3.4, arcType: ArcType.NONE,
            vertexFormat: PolylineMaterialAppearance.VERTEX_FORMAT,
          }),
        })
      })
      this.#drop()
      this.#key = key
      if (!instances.length) return
      const [front, behind] = [appearance(), appearance()]
      // Derrière un immeuble ou une colline, le trait reste visible mais s'efface.
      const primitive = new Primitive({ geometryInstances: instances, appearance: front, depthFailAppearance: behind, allowPicking: false })
      this.scene.primitives.add(primitive)
      this.#shown = { primitive, front, behind }
    } catch {
      // Nouvel essai au prochain passage.
    } finally {
      this.#busy = false
    }
  }

  async #name(lon, lat) {
    const asked = `${lon.toFixed(3)}/${lat.toFixed(3)}`
    if (asked === this.#asked) return
    this.#asked = asked
    const name = inFrance(lon, lat) ? await waterPool.run('commune', { lon, lat }).catch(() => null) : null
    if (asked === this.#asked) this.commune = name
  }

  update(dt, clearance) {
    const alpha = this.enabled ? smoothstep(...LOW, clearance) * (1 - smoothstep(...HIGH, clearance)) : 0
    if (this.#shown) {
      const { primitive, front, behind } = this.#shown
      primitive.show = alpha > 0.01
      for (const [look, k] of [[front, 0.78], [behind, this.surface.pieces?.covers ? 0 : 0.3]]) {
        look.material.uniforms.color.alpha = alpha * k
        look.material.uniforms.outlineColor.alpha = alpha * k * 0.5
      }
    }
    this.#since += dt
    if (this.#since < 0.4) return
    this.#since = 0
    if (!this.enabled || clearance > HIGH[1]) {
      this.commune = null
      this.#asked = ''
      if (!this.enabled) this.#drop()
      return
    }
    if (this.rig.flying) return
    const view = this.rig.look()
    const g = this.scene.globe.ellipsoid.cartesianToCartographic(view.target)
    if (!g) return
    const [lon, lat] = [CMath.toDegrees(g.longitude), CMath.toDegrees(g.latitude)]
    if (Math.abs(lat) > 80) return
    this.#name(lon, lat)
    if (alpha > 0) this.#load(lon, lat, view.range)
  }
}
