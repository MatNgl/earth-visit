// Répond à « où est le sol ? » et « y a-t-il un immeuble ici ? », quel que soit le rendu affiché.
import { Cartesian3, Cartographic, Math as CMath } from 'cesium'
import { groundPool } from './workers.js'

/** Marge sous laquelle la caméra ne descend jamais, au-dessus du sol ou d'un toit. */
export const MARGIN = 9

export class Surface {
  tileset = null
  city = null
  /** Morceaux de relief posés par la comparaison des tailles : ils arrêtent le regard et la caméra. */
  pieces = null
  #last = 0
  #probe = null
  #sounding = false
  #soundedAt = 0
  // Réponses de l'image en cours : la même question revient plusieurs fois, et chaque réponse coûte un parcours des tuiles.
  #heights = new Map()
  #rays = []

  constructor(scene) {
    this.scene = scene
    // Les tuiles ne changent que pendant le rendu ou entre deux images.
    for (const event of [scene.preUpdate, scene.postRender]) event.addEventListener(() => this.#forget())
  }

  #forget() {
    this.#heights.clear()
    this.#rays.length = 0
  }

  pick(ray) {
    const ground = this.#pickGround(ray)
    const piece = this.pieces?.pick(ray)
    if (!piece || !ground) return piece ?? ground
    return Cartesian3.distanceSquared(ray.origin, piece) < Cartesian3.distanceSquared(ray.origin, ground) ? piece : ground
  }

  #pickGround(ray) {
    const { origin, direction } = ray
    const known = this.#rays.find((r) => Cartesian3.equals(r.origin, origin) && Cartesian3.equals(r.direction, direction))
    if (known) return known.hit && Cartesian3.clone(known.hit)
    const hit = this.#trace(ray)
    this.#rays.push({ origin: Cartesian3.clone(origin), direction: Cartesian3.clone(direction), hit: hit && Cartesian3.clone(hit) })
    return hit
  }

  #trace(ray) {
    return this.tileset?.show ? this.tileset.pick(ray, this.scene.frameState) : this.scene.globe.pick(ray, this.scene)
  }

  /** Altitude du sol affiché, ou undefined si rien n'est encore chargé à cet endroit. */
  #ground(carto) {
    const key = `${carto.longitude}/${carto.latitude}`
    if (!this.#heights.has(key)) this.#heights.set(key, this.#measure(carto))
    return this.#heights.get(key)
  }

  #measure(carto) {
    if (!this.tileset?.show) return this.scene.globe.getHeight(carto)
    // Les tuiles photoréalistes ne se mesurent que dans le champ de vision : ailleurs, on prend le relief.
    const seen = this.tileset.getHeight(carto, this.scene)
    this.#sound(carto)
    const near = this.#probe && Math.hypot(carto.longitude - this.#probe.lon, carto.latitude - this.#probe.lat) < 0.0006
    return seen ?? (near ? this.#probe.h : undefined)
  }

  #sound(carto) {
    if (this.#sounding || performance.now() - this.#soundedAt < 120) return
    this.#sounding = true
    this.#soundedAt = performance.now()
    const [lon, lat] = [carto.longitude, carto.latitude]
    const at = [CMath.toDegrees(lon), CMath.toDegrees(lat)]
    groundPool.run('heights', { points: [at] })
      .then(([h]) => (this.#probe = { lon, lat, h: h + this.offset(...at) }), () => {})
      .finally(() => (this.#sounding = false))
  }

  heightAt(carto) {
    const h = this.#ground(carto)
    if (h !== undefined) this.#last = h
    return h ?? this.#last
  }

  /** Altitude du sol ou du relief posé par-dessus. */
  topAt(carto) {
    return Math.max(this.heightAt(carto), this.pieces?.topAt(carto) ?? -Infinity)
  }

  get settled() {
    return this.tileset?.show ? this.tileset.tilesLoaded : this.scene.globe.tilesLoaded
  }

  /** Altitude minimale autorisée : le sol, jamais sous le niveau 0, plus le bâtiment éventuel. */
  floorAt(carto) {
    const ground = this.#ground(carto)
    const roof = this.tileset?.show || !this.city?.enabled ? 0
      : this.city.roofAt(CMath.toDegrees(carto.longitude), CMath.toDegrees(carto.latitude))
    return Math.max(0, (ground ?? 0) + roof, this.pieces?.topAt(carto) ?? 0) + MARGIN
  }

  /** Hauteur de la caméra au-dessus du sol. */
  clearance() {
    const c = this.scene.camera.positionCartographic
    if (c.height > 200000) return c.height
    return Math.max(1, c.height - this.heightAt(new Cartographic(c.longitude, c.latitude)))
  }

  // Les tuiles Google mesurent depuis l'ellipsoïde : en Europe, le sol y est environ 48 m plus haut.
  offset(lon, lat) {
    return this.tileset && lon > -12 && lon < 30 && lat > 35 && lat < 62 ? 48 : 0
  }
}
