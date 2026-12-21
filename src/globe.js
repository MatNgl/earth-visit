// La planète : imagerie satellite, relief, océans, atmosphère, nuages et lumières nocturnes.
import {
  BlendingState, Cartesian3, CesiumWidget, Color, Credit, DiscardMissingTileImagePolicy, EllipsoidGeometry,
  EllipsoidSurfaceAppearance, GeometryInstance, ImageryLayer, JulianDate, Material, Matrix3, Matrix4, PixelFormat, Primitive,
  Rectangle, RequestScheduler, Texture, UrlTemplateImageryProvider, WebMercatorTilingScheme,
} from 'cesium'
import { NIGHT_URL, esriUrl, ignUrl, inFrance } from './data/sources.js'
import { clamp, latToY, lerp, lonToX, smoothstep } from './geo.js'
import { smoothPrograms } from './gpu.js'
import { OpenTerrain } from './terrain.js'
import { groundPool, waterPool, wavePool } from './workers.js'

const template = (fn) => fn('{z}', '{x}', '{y}')
const DEG = 180 / Math.PI

const EMPTY = Object.assign(document.createElement('canvas'), { width: 1, height: 1 })

class FranceImagery extends UrlTemplateImageryProvider {
  #probe = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).getContext('2d', { willReadFrequently: true })

  /** Au large et aux frontières, l'IGN renvoie des images blanches : on laisse alors voir l'imagerie mondiale. */
  #blank(image) {
    this.#probe.drawImage(image, 0, 0, 8, 8)
    const px = this.#probe.getImageData(0, 0, 8, 8).data
    let white = 0
    for (let i = 0; i < px.length; i += 4) if (px[i] > 251 && px[i + 1] > 251 && px[i + 2] > 251) white++
    return white > 5
  }

  requestImage(x, y, level, request) {
    const r = this.tilingScheme.tileXYToRectangle(x, y, level)
    const lons = [r.west * DEG, r.east * DEG]
    const lats = [r.south * DEG, r.north * DEG]
    // En dessous du zoom 13, l'IGN sert d'autres images, aux couleurs criardes.
    const covered = level > 12 && lons.every((lon) => lats.every((lat) => inFrance(lon, lat)))
    if (!covered) return Promise.resolve(EMPTY)
    return super.requestImage(x, y, level, request)?.then((image) => (this.#blank(image) ? EMPTY : image))
  }
}

class WaterImagery extends UrlTemplateImageryProvider {
  #pending = 0
  requestImage(x, y, level) {
    // Une couche sans image parente bloque la tuile entière : le premier niveau répond donc tout de suite.
    if (level < 13) return Promise.resolve(EMPTY)
    if (this.#pending > 16) return undefined
    this.#pending++
    return waterPool.run('water', { z: level, x, y }).then((r) => r?.bitmap ?? EMPTY).finally(() => this.#pending--)
  }
}

function makeClouds(scene) {
  const radius = 6378137 + 14000
  const material = new Material({
    translucent: true,
    fabric: {
      uniforms: { image: Material.DefaultImageId, strength: 1 },
      source: `
        czm_material czm_getMaterial(czm_materialInput m) {
          czm_material o = czm_getDefaultMaterial(m);
          o.diffuse = vec3(1.0);
          o.alpha = texture(image, m.st).r * strength;
          return o;
        }`,
    },
  })
  const clouds = new Primitive({
    geometryInstances: new GeometryInstance({
      geometry: new EllipsoidGeometry({
        radii: new Cartesian3(radius, radius, radius - 21000),
        stackPartitions: 128,
        slicePartitions: 128,
        vertexFormat: EllipsoidSurfaceAppearance.VERTEX_FORMAT,
      }),
    }),
    appearance: new EllipsoidSurfaceAppearance({
      material,
      aboveGround: false,
      translucent: true,
      renderState: { depthTest: { enabled: true }, depthMask: false, cull: { enabled: true }, blending: BlendingState.ALPHA_BLEND },
      fragmentShaderSource: `
        in vec3 v_positionMC;
        in vec3 v_positionEC;
        in vec2 v_st;
        void main() {
          czm_materialInput m;
          vec3 n = normalize(czm_normal3D * normalize(v_positionMC));
          m.s = v_st.s; m.st = v_st; m.str = vec3(v_st, 0.0);
          m.normalEC = n; m.positionToEyeEC = -v_positionEC;
          czm_material c = czm_getMaterial(m);
          float sun = dot(n, czm_lightDirectionEC);
          float day = smoothstep(-0.12, 0.35, sun);
          float rim = smoothstep(0.0, 0.35, dot(n, normalize(-v_positionEC)));
          vec3 tone = mix(vec3(1.0, 0.72, 0.5), vec3(1.0), smoothstep(0.0, 0.3, sun)) * mix(0.02, 1.0, day);
          out_FragColor = vec4(tone, c.alpha * rim * mix(0.35, 1.0, day));
        }`,
    }),
    asynchronous: true,
  })
  scene.primitives.add(clouds)
  let spin = 0
  let loaded = false
  // Décodée hors du fil principal : confiée telle quelle à Cesium, cette image arrête tout pendant 140 ms.
  fetch('textures/clouds.webp')
    .then((r) => r.blob())
    .then((blob) => createImageBitmap(blob, { imageOrientation: 'flipY' }))
    .then((source) => {
      material.uniforms.image = new Texture({ context: scene.context, source, pixelFormat: PixelFormat.RED, flipY: false })
      source.close()
      loaded = true
    })
    .catch(() => {}) // sans nuages, la planète reste visible
  return (dt, height) => {
    const strength = smoothstep(350000, 3500000, height) * 0.92
    clouds.show = loaded && strength > 0.005
    material.uniforms.strength = strength
    spin += dt * 0.0012
    Matrix4.fromRotationTranslation(Matrix3.fromRotationZ(spin), Cartesian3.ZERO, clouds.modelMatrix)
  }
}

export function createGlobe(container, credits) {
  // Un voyage dure moins de cinq secondes : les images doivent arriver en parallèle.
  RequestScheduler.maximumRequests = 120
  RequestScheduler.maximumRequestsPerServer = 40
  const warmed = new Set()
  const widget = new CesiumWidget(container, {
    baseLayer: false,
    terrainProvider: new OpenTerrain(),
    creditContainer: credits,
    showRenderLoopErrors: false,
    msaaSamples: 4,
    shadows: false,
    contextOptions: { webgl: { powerPreference: 'high-performance', preserveDrawingBuffer: false } },
  })
  const { scene } = widget
  const { globe } = scene
  widget.useBrowserRecommendedResolution = false
  widget.resolutionScale = Math.min(1, 1.5 / devicePixelRatio)
  widget.clock.shouldAnimate = false
  smoothPrograms(scene)
  // Cesium mesure la page à chaque image, ce qui force un recalcul de la mise en page : on ne le fait qu'au besoin.
  const resize = widget.resize
  let resized = true
  widget.resize = () => {
    if (!resized && !widget._forceResize && widget._lastDevicePixelRatio === devicePixelRatio) return
    resized = false
    resize.call(widget)
  }
  new ResizeObserver(() => (resized = true)).observe(widget.canvas)

  const tilingScheme = new WebMercatorTilingScheme()
  const world = new ImageryLayer(new UrlTemplateImageryProvider({
    url: template(esriUrl),
    tilingScheme,
    maximumLevel: 19,
    credit: new Credit('Imagerie : Esri, Maxar, Earthstar Geographics', true),
    tileDiscardPolicy: new DiscardMissingTileImagePolicy({
      missingImageUrl: esriUrl(19, 0, 0),
      pixelsToCheck: [[0, 0], [120, 140], [200, 20], [80, 200], [160, 60]].map(([x, y]) => ({ x, y })),
      disableCheckIfAllPixelsAreTransparent: true,
    }),
  }), { contrast: 1.04, saturation: 1.12 })
  const france = new ImageryLayer(new FranceImagery({
    url: template(ignUrl),
    tilingScheme,
    maximumLevel: 19,
    rectangle: Rectangle.fromDegrees(-5.4, 41.3, 9.6, 51.1),
    credit: new Credit('France : IGN, BD ORTHO et BD TOPO', true),
  }), { minimumTerrainLevel: 9, contrast: 1.05, saturation: 1.18 })
  const water = new ImageryLayer(new WaterImagery({ url: 'eau/{z}/{x}/{y}', tilingScheme, maximumLevel: 17 }), {
    minimumTerrainLevel: 9,
  })
  const night = new ImageryLayer(new UrlTemplateImageryProvider({
    url: NIGHT_URL,
    tilingScheme,
    maximumLevel: 8,
    rectangle: Rectangle.fromDegrees(-180, -58, 180, 76),
    credit: new Credit('Lumières nocturnes : NASA Black Marble', true),
  }), { dayAlpha: 0, nightAlpha: 1, brightness: 2.2, contrast: 1.9, saturation: 0.7 })
  for (const layer of [world, france, water, night]) scene.imageryLayers.add(layer)

  globe.baseColor = Color.fromCssColorString('#0b2036')
  globe.enableLighting = true
  globe.dynamicAtmosphereLighting = true
  globe.dynamicAtmosphereLightingFromSun = true
  globe.showGroundAtmosphere = true
  globe.lightingFadeOutDistance = 0
  globe.lightingFadeInDistance = 1
  globe.maximumScreenSpaceError = 1.6
  globe.tileCacheSize = 400
  // Temps accordé par image au chargement du sol. Cesium en prend 5, ce qui se voit à l'arrivée d'un voyage.
  globe._surface._loadQueueTimeSlice = 1.5
  globe.preloadSiblings = true
  globe.depthTestAgainstTerrain = true
  globe.showWaterEffect = true
  // Vagues de Cesium creusées 1,4 fois : celles d'origine se voient à peine de près.
  globe.oceanNormalMapUrl = 'textures/waves.jpg'
  // Un air plus pur que le réglage d'origine, qui jaunit l'horizon des vues rasantes.
  for (const air of [globe, scene.skyAtmosphere]) {
    air.atmosphereRayleighCoefficient = new Cartesian3(3.4e-6, 8.1e-6, 17.6e-6)
    air.atmosphereMieCoefficient = new Cartesian3(7.4e-6, 7.4e-6, 7.4e-6)
  }
  globe.atmosphereLightIntensity = 14
  scene.skyAtmosphere.atmosphereLightIntensity = 60
  scene.fog.enabled = true
  scene.fog.density = 0.00032
  scene.highDynamicRange = false
  scene.postProcessStages.fxaa.enabled = false

  scene.frameState.creditDisplay.addStaticCredit(new Credit('Bâtiments et noms : © OpenStreetMap, OpenFreeMap', true))

  const updateClouds = makeClouds(scene)

  // Le soleil suit le visiteur : l'heure affichée est toujours l'heure solaire du lieu survolé.
  const june = JulianDate.fromIso8601('2026-06-08T00:00:00Z')
  let hour = 16.2
  let chosen = null
  let haste = 0
  return {
    widget,
    scene,
    layers: { world, france, water, night },
    get hour() {
      return hour
    },
    /** Met en cache les images de la destination, pour qu'elle soit nette à l'arrivée. */
    warm(lon, lat) {
      const key = `${lon.toFixed(2)}/${lat.toFixed(2)}`
      if (warmed.has(key)) return
      warmed.add(key)
      const url = inFrance(lon, lat) ? ignUrl : esriUrl
      for (const z of [6, 8, 10, 12, 13, 14, 15, 16, 17]) {
        const [x, y] = [Math.floor(lonToX(lon, z)), Math.floor(latToY(lat, z))]
        const r = z > 13 ? 1 : 0
        for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) fetch((z > 12 ? url : esriUrl)(z, x + i, y + j)).catch(() => {})
      }
      wavePool.run('prime', { lon, lat }).catch(() => {})
      for (let z = 3; z <= 12; z++) groundPool.run('heights', { points: [[lon, lat]], z }).catch(() => {})
    },
    /** En voyage, on saute les détails intermédiaires. La finesse revient peu à peu, sans rafale de dalles à l'arrivée. */
    travelling(on, dt) {
      haste = clamp(haste + (on ? dt / 0.4 : -dt / 3), 0, 1)
      globe.maximumScreenSpaceError = 1.6 * (5 / 1.6) ** haste
      globe.preloadSiblings = haste === 0
    },
    setHour(h) {
      chosen = h
    },
    update(dt, height, lon) {
      const auto = lerp(10.4, 16.2, smoothstep(1500000, 12000000, height))
      hour += ((chosen ?? auto) - hour) * (1 - Math.exp(-dt * 3))
      JulianDate.addSeconds(june, (hour - lon / 15) * 3600, widget.clock.currentTime)
      updateClouds(dt, height)
      // L'IGN ne couvre que les niveaux fins : on le fond avec l'imagerie mondiale avant que le damier n'apparaisse.
      france.alpha = 1 - smoothstep(9000, 20000, height)
      night.show = height > 30000
      night.alpha = clamp((height - 30000) / 250000, 0, 1)
      // Près du sol, Cesium voile les tuiles proches mais pas celles prises dans la brume : on voit la couture.
      // Le voile s'efface donc pendant la descente, puis la brume seule donne la profondeur.
      const veil = height > 14000
      if (globe.showGroundAtmosphere !== veil) globe.showGroundAtmosphere = veil
      globe.atmosphereLightIntensity = veil ? lerp(1, 14, smoothstep(14000, 400000, height)) : 14
      // Sans voile, l'image est 1,47 fois plus sombre : la luminosité des photos compense exactement au seuil.
      const gain = veil ? lerp(0.76, 1, smoothstep(14000, 90000, height)) : 1.11
      for (const layer of [world, france, water]) layer.brightness = gain
    },
  }
}
