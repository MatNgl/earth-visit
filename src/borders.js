// Affiche les limites entre communes d'un trait léger, quand on regarde une ville d'assez loin.
import {
  ArcType, Cartesian3, Color, GeometryInstance, Material, Math as CMath, PolylineGeometry, PolylineMaterialAppearance,
  Primitive,
} from 'cesium'
import { inFrance } from './data/sources.js'
import { latToY, lonToX, smoothstep } from './geo.js'
import { waterPool } from './workers.js'

const LINE = Color.fromCssColorString('#fff1c4')
const LOW = [450, 1000] // apparition progressive, en mètres au-dessus du sol
const HIGH = [38000, 60000]
const MINOR = [17000, 36000] // plus haut, les communes se touchent toutes à l'écran : seuls restent les départements
const FADE = 0.7 // secondes, fondu entre deux tracés
const WIDTH = 7 // pixels occupés par le trait et son ombre

/**
 * Trait fin aux bords doux, posé sur une ombre légère. Il s'efface en s'éloignant du point regardé : vers l'horizon,
 * les limites se tasseraient en pelote.
 */
const appearance = () => new PolylineMaterialAppearance({
  translucent: true,
  material: new Material({
    translucent: true,
    fabric: {
      uniforms: { color: LINE, alpha: 0, core: 0.8, reach: 1000 },
      source: `
        czm_material czm_getMaterial(czm_materialInput m) {
          czm_material o = czm_getDefaultMaterial(m);
          float across = abs(m.st.t - 0.5) * ${WIDTH.toFixed(1)};
          float line = 1.0 - smoothstep(core * 0.5, core * 0.5 + 0.9, across);
          float shade = exp(-across * across * 0.32) * 0.34;
          float a = line + shade * (1.0 - line);
          float far = 1.0 - smoothstep(reach, reach * 2.4, length(m.positionToEyeEC));
          o.diffuse = color.rgb * line / max(a, 0.001);
          o.emission = vec3(0.0);
          o.alpha = a * alpha * far;
          return o;
        }`,
    },
  }),
})

/** Opacité et finesse du trait selon la hauteur : présent près de la ville, discret vu de haut. */
export function lineLook(clearance) {
  const height = smoothstep(Math.log(2000), Math.log(24000), Math.log(Math.max(clearance, 1)))
  return { strength: 0.8 - 0.2 * height, core: 1.5 - 0.6 * height }
}

export class Borders {
  enabled = true
  /** Commune française survolée, quand elle est connue. */
  commune = null
  /** Tracés affichés : le plus récent en tête, les anciens s'effacent. */
  #shown = []
  #key = ''
  #busy = false
  #since = 0
  #asked = ''
  #reach = 1500

  constructor(scene, rig, surface) {
    Object.assign(this, { scene, rig, surface })
  }

  #erase({ parts }) {
    for (const { primitive } of parts) this.scene.primitives.remove(primitive)
  }

  #drop() {
    for (const line of this.#shown) this.#erase(line)
    this.#shown = []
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
      this.#key = key
      const lift = this.surface.offset(lon, lat) + 5
      const kinds = { major: [], minor: [] }
      let spent = performance.now()
      for (const [kind, flat] of Object.entries(lines).flatMap(([k, list]) => list.map((l) => [k, l]))) {
        for (let i = 2; i < flat.length; i += 3) flat[i] += lift
        kinds[kind].push(new GeometryInstance({
          geometry: new PolylineGeometry({
            positions: Cartesian3.fromDegreesArrayHeights(flat), width: WIDTH, arcType: ArcType.NONE,
            vertexFormat: PolylineMaterialAppearance.VERTEX_FORMAT,
          }),
        }))
        // Autour d'une métropole, il y a des milliers de points : on rend la main avant que l'image ne saute.
        if (performance.now() - spent < 2) continue
        await new Promise((r) => requestAnimationFrame(r))
        spent = performance.now()
      }
      if (!this.enabled) return
      if (!kinds.major.length && !kinds.minor.length) {
        for (const look of this.#shown) look.leaving = true
        return
      }
      const parts = []
      for (const [kind, geometryInstances] of Object.entries(kinds)) {
        if (!geometryInstances.length) continue
        const [front, behind] = [appearance(), appearance()]
        // Derrière un immeuble ou une colline, le trait reste visible mais s'efface.
        const primitive = new Primitive({ geometryInstances, appearance: front, depthFailAppearance: behind, allowPicking: false })
        this.scene.primitives.add(primitive)
        parts.push({ kind, primitive, front, behind })
      }
      this.#shown.unshift({ parts, fade: 0 })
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
    const { strength, core } = lineLook(clearance)
    const weight = { major: 1, minor: 1 - smoothstep(...MINOR, clearance) }
    // Distance du point regardé : au-delà, les traits s'estompent.
    if (this.#shown.length && alpha > 0.01) this.#reach = Math.max(1500, this.rig.look().range * 1.25)
    // L'ancien tracé ne s'efface qu'une fois le nouveau prêt : sinon les limites clignotent.
    const isReady = (line) => line.parts.every((p) => p.primitive.ready)
    const ready = this.#shown.findIndex(isReady)
    for (const [i, line] of [...this.#shown.entries()]) {
      const gone = line.leaving || (ready >= 0 && i > ready)
      const set = isReady(line)
      if (set) line.fade = Math.min(1, Math.max(0, line.fade + (gone ? -dt : dt) / FADE))
      if (gone && line.fade === 0) {
        this.#erase(line)
        this.#shown.splice(this.#shown.indexOf(line), 1)
        continue
      }
      for (const { kind, primitive, front, behind } of line.parts) {
        const seen = alpha * line.fade * weight[kind]
        // Cesium ne prépare que ce qui est montré : un tracé neuf reste donc « visible » jusqu'à ce qu'il soit prêt.
        primitive.show = alpha > 0.01 && (seen > 0.01 || !set)
        for (const [look, k] of [[front, strength], [behind, this.surface.pieces?.covers ? 0 : strength * 0.22]]) {
          Object.assign(look.material.uniforms, { alpha: seen * k, core, reach: this.#reach })
        }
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
