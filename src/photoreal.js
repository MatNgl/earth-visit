// Rendu photoréaliste 3D de Google, diffusé par Cesium ion. Facultatif : il demande un jeton personnel.
import { Cesium3DTileset, Ion } from 'cesium'

const ASSET = 2275207
const SWITCH = 90000
const STORE = 'earth-visit:ion'

export class Photoreal {
  tileset = null
  #ready = false

  constructor(globe, surface, city) {
    Object.assign(this, { scene: globe.scene, surface, city })
  }

  static savedToken() {
    return localStorage.getItem(STORE) || import.meta.env.VITE_CESIUM_ION_TOKEN || ''
  }

  async enable(token) {
    this.disable()
    Ion.defaultAccessToken = token
    const tileset = await Cesium3DTileset.fromIonAssetId(ASSET, {
      maximumScreenSpaceError: 12,
      enableCollision: true,
      showCreditsOnScreen: true,
      preloadWhenHidden: true,
      show: false,
    })
    tileset.initialTilesLoaded.addEventListener(() => (this.#ready = true))
    this.scene.primitives.add(tileset)
    this.tileset = tileset
    this.surface.tileset = tileset
    localStorage.setItem(STORE, token)
  }

  disable({ forget = false } = {}) {
    if (forget) localStorage.removeItem(STORE)
    if (this.tileset) this.scene.primitives.remove(this.tileset)
    this.tileset = null
    this.surface.tileset = null
    this.#ready = false
    this.scene.globe.show = true
    this.city.covered = false
  }

  update(height) {
    if (!this.tileset) return
    const on = this.#ready && height < (this.tileset.show ? SWITCH * 1.25 : SWITCH)
    if (on === this.tileset.show) return
    this.tileset.show = on
    this.scene.globe.show = !on
    this.city.covered = on
  }
}
