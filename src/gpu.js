// Programmes graphiques : compilés en parallèle et en peu de variantes, pour que l'image ne se fige jamais.
// Cesium les compile au moment de dessiner et attend le résultat : 100 à 700 ms de blocage à chaque nouveauté.
import {
  Cartesian4, DerivedCommand, DrawCommand, Model, PixelFormat, Primitive, SceneMode, ShaderProgram, TerrainEncoding,
  Texture, _shadersBrdfLutGeneratorFS as brdfSource,
} from 'cesium'
import { Sea, withSea } from './sea.js'

/** Nombres de photos superposées pour lesquels on prépare le sol. Les places en trop reçoivent une image transparente. */
export const SLOTS = [3, 6, 9, 14]
/** Compilations menées de front : au-delà, un programme attendu tout de suite ferait la queue. */
const AT_ONCE = 4
/** Durée, en images, pendant laquelle un objet nouveau peut encore attendre ses programmes. */
const NEWCOMER = 120

const HAZE = 0 // près du sol : brume seule
const VEIL = 1 // en altitude : voile de l'atmosphère
const SPACE = 2 // depuis l'espace : voile calculé au pixel

const NOWHERE = new Cartesian4(0, 0, 0, 0)
const PLAIN = new Cartesian4(0, 0, 1, 1)

/** Complète les photos d'une dalle jusqu'à `slots` avec des images invisibles. */
export function pad(p, count, slots, blank) {
  for (let i = count; i < slots; i++) {
    p.dayTextures[i] = blank
    p.dayTextureTranslationAndScale[i] = PLAIN
    p.dayTextureTexCoordsRectangle[i] = NOWHERE
    p.dayTextureUseWebMercatorT[i] = false
    p.dayTextureAlpha[i] = 0
    p.dayTextureNightAlpha[i] = p.dayTextureDayAlpha[i] = 1
    p.dayTextureBrightness[i] = p.dayTextureContrast[i] = p.dayTextureSaturation[i] = 1
  }
}

/** Compilation sans attente, grâce à KHR_parallel_shader_compile. */
class Compiler {
  #jobs = new Map()

  constructor(gl, parallel) {
    Object.assign(this, { gl, parallel })
    const compiler = this
    const { _bind, finalDestroy } = ShaderProgram.prototype
    ShaderProgram.prototype._bind = function () {
      if (!this._program) compiler.adopt(this)
      _bind.call(this)
    }
    ShaderProgram.prototype.finalDestroy = function () {
      const job = compiler.#jobs.get(this)
      if (job) {
        compiler.#jobs.delete(this)
        for (const shader of [job.vertex, job.fragment]) gl.deleteShader(shader)
        gl.deleteProgram(job.program)
      }
      return finalDestroy.call(this)
    }
  }

  get busy() {
    return this.#jobs.size
  }

  start(shader) {
    if (shader._program || this.#jobs.has(shader)) return
    const { gl } = this
    const compile = (type, text) => {
      const s = gl.createShader(type)
      gl.shaderSource(s, text)
      gl.compileShader(s)
      return s
    }
    const vertex = compile(gl.VERTEX_SHADER, shader._vertexShaderText)
    const fragment = compile(gl.FRAGMENT_SHADER, shader._fragmentShaderText)
    const program = gl.createProgram()
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    for (const [name, at] of Object.entries(shader._attributeLocations ?? {})) gl.bindAttribLocation(program, at, name)
    gl.linkProgram(program)
    this.#jobs.set(shader, { program, vertex, fragment })
  }

  /** Vrai si le programme peut servir tout de suite. Ne bloque jamais. */
  ready(shader) {
    if (shader._program) return true
    const job = this.#jobs.get(shader)
    if (!job || !this.parallel) return false
    job.done ||= this.gl.getProgramParameter(job.program, this.parallel.COMPLETION_STATUS_KHR)
    return job.done
  }

  /** Confie à Cesium le programme déjà compilé : il croit le fabriquer, on lui tend le nôtre. */
  adopt(shader) {
    const job = this.#jobs.get(shader)
    if (!job) return
    this.#jobs.delete(shader)
    const { gl } = this
    const nothing = () => {}
    const stand = {
      createShader: (type) => (type === gl.VERTEX_SHADER ? job.vertex : job.fragment),
      createProgram: () => job.program,
      shaderSource: nothing, compileShader: nothing, attachShader: nothing, bindAttribLocation: nothing, linkProgram: nothing,
    }
    Object.assign(gl, stand)
    try {
      shader.numberOfVertexAttributes // la lecture déclenche l'initialisation
    } finally {
      for (const name in stand) delete gl[name]
    }
  }

  /**
   * Premier dessin, invisible : le pilote ne finit de traduire un programme qu'à son premier usage, ce qui arrête
   * l'image 100 ms. À appeler entre deux images, quand Cesium a tout délié.
   */
  rehearse(shader) {
    const { gl } = this
    if (!this.stage) {
      const texture = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 4, 4)
      gl.bindTexture(gl.TEXTURE_2D, null)
      const frame = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      this.stage = { frame, empty: gl.createVertexArray() }
    }
    const mask = gl.getParameter(gl.COLOR_WRITEMASK)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.stage.frame)
    gl.bindVertexArray(this.stage.empty)
    gl.colorMask(true, true, true, true)
    gl.useProgram(shader._program)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.colorMask(...mask)
    gl.useProgram(null)
    gl.bindVertexArray(null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  /** Termine un programme prêt, un seul à la fois : la lecture de ses réglages coûte quelques millisecondes. */
  finishOne() {
    for (const shader of this.#jobs.keys()) {
      if (!this.ready(shader)) continue
      this.adopt(shader)
      return this.rehearse(shader)
    }
  }
}

/**
 * Ramène les dizaines de variantes du sol à quelques-unes, qui donnent la même image : un réglage neutre (luminosité 1,
 * opacité 1, brume de densité nulle, aucun plan d'eau) ne change rien au calcul, seulement au nombre de programmes.
 */
class Ground {
  #programs = new Map()

  constructor(scene, compiler) {
    const provider = scene.globe._surface.tileProvider
    const set = provider._surfaceShaderSet
    Object.assign(this, { scene, compiler, context: scene.context, make: set.getShaderProgram.bind(set) })
    // Le sol reçoit notre eau, même quand Cesium recompose son programme.
    let source = withSea(set.baseFragmentShaderSource)
    Object.defineProperty(set, 'baseFragmentShaderSource', { get: () => source, set: (v) => (source = withSea(v)) })
    const sea = new Sea(scene)
    this.land = new Texture({
      context: this.context, pixelFormat: PixelFormat.RGBA, source: { width: 1, height: 1, arrayBufferView: new Uint8Array([0, 0, 0, 255]) },
    })
    set.getShaderProgram = (o) => {
      const count = o.numberOfDayTextures
      const map = provider._uniformMaps[provider._usedDrawCommands - 1]
      sea.dress(provider._drawCommands[provider._usedDrawCommands - 1].owner, map)
      if (!this.#usual(o, set)) return this.make(o)
      const { properties } = map
      const mode = !o.showGroundAtmosphere || o.enableFog ? HAZE : o.perFragmentGroundAtmosphere ? SPACE : VEIL
      const packed = o.surfaceTile.renderedMesh.encoding.quantization
      const { slots, base } = this.#pick(mode, packed, count)
      pad(properties, count, slots, this.context.defaultTexture)
      properties.waterMask ??= this.land
      properties.oceanNormalMap ??= this.context.defaultNormalTexture
      return base
    }
  }

  /** Les réglages dont le site ne se sert pas passent par le chemin d'origine. */
  #usual(o, set) {
    return o.numberOfDayTextures <= SLOTS.at(-1) && o.enableLighting && o.dynamicAtmosphereLighting && o.dynamicAtmosphereLightingFromSun
      && this.scene.globe.showWaterEffect && o.frameState.mode === SceneMode.SCENE3D && !set.material
      && !(o.applyHue || o.applyGamma || o.applySplit || o.hasImageryLayerCutout || o.colorCorrect || o.highlightFillTile
        || o.colorToAlpha || o.hasGeodeticSurfaceNormals || o.hasExaggeration || o.translucent || o.applyVectors
        || o.enableClippingPlanes || o.enableClippingPolygons || o.clippedByBoundaries || o.hasVertexNormals)
  }

  /** La plus petite variante prête qui contient toutes les photos ; à défaut, la plus petite tout court. */
  #pick(mode, packed, count) {
    let first = null
    for (const slots of SLOTS) {
      if (slots < count) continue
      const known = this.#programs.get(mode * 100 + packed * 50 + slots)
      if (known && this.compiler.ready(known.drawn)) return known
      first ??= slots
    }
    return this.program(mode, packed, first)
  }

  program(mode, packed, slots) {
    const key = mode * 100 + packed * 50 + slots
    if (!this.#programs.has(key)) {
      const base = this.make({
        frameState: this.scene.frameState,
        surfaceTile: { renderedMesh: { encoding: { quantization: packed, getAttributeLocations: TerrainEncoding.prototype.getAttributeLocations } } },
        numberOfDayTextures: slots,
        applyBrightness: true, applyContrast: true, applySaturation: true, applyAlpha: true, applyDayNightAlpha: true,
        applyHue: false, applyGamma: false, applySplit: false,
        hasWaterMask: true, showReflectiveOcean: true, showOceanWaves: true,
        enableLighting: true, dynamicAtmosphereLighting: true, dynamicAtmosphereLightingFromSun: true,
        showGroundAtmosphere: mode !== HAZE, perFragmentGroundAtmosphere: mode === SPACE, enableFog: mode === HAZE,
        hasVertexNormals: false, useWebMercatorProjection: false, clippedByBoundaries: false, hasImageryLayerCutout: false,
        enableClippingPlanes: false, enableClippingPolygons: false, colorCorrect: false, highlightFillTile: false, colorToAlpha: false,
        hasGeodeticSurfaceNormals: false, hasExaggeration: false, showUndergroundColor: false, translucent: false, applyVectors: false,
      })
      // Ce qui est dessiné est la version à profondeur logarithmique, que Cesium retrouvera dans son cache.
      const drawn = DerivedCommand.createLogDepthCommand(new DrawCommand({ shaderProgram: base }), this.context).command.shaderProgram
      this.#programs.set(key, { slots, base, drawn })
    }
    return this.#programs.get(key)
  }
}

/** À appeler avant la première image. */
export function smoothPrograms(scene) {
  const { context } = scene
  const gl = context._gl
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  const compiler = new Compiler(gl, parallel)
  const ground = new Ground(scene, compiler)

  // Au-delà de 800 km, Cesium coupe la brume, ce qui reconstruit chaque immeuble avec un autre programme. Une brume de
  // densité nulle laissée active ne change rien à l'image.
  const fog = scene.fog.update
  scene.fog.update = function (frameState) {
    fog.call(this, frameState)
    frameState.fog.enabled = this.enabled
    // Cesium ne remplit ce facteur que près du sol ; sans lui, il découperait la planète en dalles sans fin.
    frameState.fog.sse ??= this.screenSpaceErrorFactor
    frameState.fog.visualDensityScalar ??= this.visualDensityScalar
    frameState.fog.minimumBrightness ??= this.minimumBrightness
  }

  // Cesium lit les attributs pour une simple vérification, ce qui compile un programme qui ne sert jamais.
  const { shaderCache } = context
  const find = shaderCache.getShaderProgram
  // Il jette aussi les programmes dès que plus rien ne s'en sert, pour les recompiler au quartier suivant : on les garde.
  shaderCache.destroyReleasedShaderPrograms = () => {}
  shaderCache.getShaderProgram = function (options) {
    const shader = find.call(this, options)
    if (!Object.hasOwn(shader, 'vertexAttributes')) {
      Object.defineProperty(shader, 'vertexAttributes', { get: () => shader._vertexAttributes ?? {} })
    }
    return shader
  }
  if (!parallel) return

  // Un immeuble, un nuage ou un trait apparaît quand son programme est prêt, sans arrêter l'image.
  const met = new WeakMap()
  const fresh = new Set()
  const draw = context.draw
  context.draw = function (command, passState, shader, uniformMap) {
    const owner = command._owner
    if (owner instanceof Model || owner instanceof Primitive) {
      const program = shader ?? command._shaderProgram
      const now = scene.frameState.frameNumber
      if (!met.has(owner)) met.set(owner, now)
      // Un objet déjà à l'écran ne doit pas clignoter : s'il change de programme, on l'attend.
      if (!program._program && now - met.get(owner) < NEWCOMER) {
        compiler.start(program)
        // Prêt : il sera essayé hors écran après cette image, et dessiné à la suivante.
        if (compiler.ready(program)) fresh.add(program)
        else met.delete(owner)
        return
      }
    }
    draw.call(this, command, passState, shader, uniformMap)
  }

  // Le reste se prépare en tâche de fond, en commençant par ce qu'on voit.
  let queue = null
  scene.postRender.addEventListener(() => {
    if (!queue) {
      const low = scene.camera.positionCartographic.height < 14000
      const all = []
      for (const mode of low ? [HAZE, VEIL, SPACE] : [SPACE, VEIL, HAZE]) {
        for (const packed of [0, 1]) for (const slots of [6, 3, 9, 14]) all.push([mode, packed, slots])
      }
      // Les petites dalles compactes ne se voient que de près.
      all.sort((a, b) => (a[0] !== HAZE && a[1]) - (b[0] !== HAZE && b[1]))
      queue = all.map((v) => () => ground.program(...v).drawn)
      // Table de reflets de Cesium, demandée par le premier immeuble.
      queue.unshift(() => context.createViewportQuadCommand(brdfSource).shaderProgram)
    }
    for (const program of fresh) {
      if (program.isDestroyed()) continue
      compiler.adopt(program)
      compiler.rehearse(program)
    }
    fresh.clear()
    compiler.finishOne()
    if (queue.length && compiler.busy < AT_ONCE) compiler.start(queue.shift()())
  })
}
