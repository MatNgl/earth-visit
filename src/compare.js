// Pose des montagnes, des monuments et des pays à leur vraie taille, là où se trouve le visiteur.
// Les solides viennent de worker/pieces.js et ne sont jamais mis à l'échelle : on ne fait que les déplacer.
import {
  Cartesian2, Cartesian3, Cartographic, Color, Ellipsoid, IntersectionTests, Material, Math as CMath, Matrix3, Matrix4, PolylineCollection,
  Quaternion, Ray, SceneTransforms, Transforms,
} from 'cesium'
import { localSun, solid } from './city3d.js'
import { RAD, distance, smoothstep } from './geo.js'
import { capOf, formatArea, formatHeight, framed, growth, keyOf, lineUp, travel, veil, viewRange } from './lineup.js'
import { piecePool } from './workers.js'
import { reliefHeight } from './worker/relief.js'

export const MAX_PIECES = 8
// Depuis l'espace, une montagne n'a pas de voisinage : on la pose à côté d'une ville connue.
const PARIS = { lon: 2.2945, lat: 48.8584, heading: 128 * RAD }
const FAR = 400000

const TYPES = ['relief', 'landmark', 'country']
/** Temps laissé aux clics suivants avant de déplacer la caméra : plusieurs ajouts ne font qu'un voyage. */
const PATIENCE = 320
/** De combien la base d'un élément replié descend sous le sol, pour ne rien laisser dépasser. */
const sink = { relief: (r) => 8 + r * 0.001, landmark: (r) => 4 + r * 0.08, country: () => 0 }

/** Une seule matière pour tous les traits d'un élément : ils se dessinent d'un coup et s'estompent ensemble. */
const line = () => {
  const ink = Material.fromType('PolylineOutline', {
    color: Color.fromCssColorString('#ffe28a').withAlpha(0), outlineColor: Color.fromCssColorString('#0a1626').withAlpha(0), outlineWidth: 1.2,
  })
  // Chaque trait veut détruire sa matière en partant : partagée, elle le serait deux fois. Sans image, elle n'a rien à libérer.
  ink.destroy = () => undefined
  return ink
}
const fade = (material, alpha) => {
  material.uniforms.color.alpha = alpha * 0.92
  material.uniforms.outlineColor.alpha = alpha * 0.55
}
// Objets de calcul réutilisés à chaque image, pour ne pas solliciter le ramasse-miettes.
const spot = new Cartographic()
const local = { o: new Cartesian3(), d: new Cartesian3(), p: new Cartesian3(), v: new Cartesian3(), w: new Cartesian3() }
const spin = new Matrix4()
const pixel = new Cartesian2()
const tickStep = (h) => [10, 50, 100, 500, 1000].find((s) => h / s <= 10) ?? 1000
const degrees = (carto) => [CMath.toDegrees(carto.longitude), CMath.toDegrees(carto.latitude)]

export class Compare {
  /** Éléments demandés, posés ou en chargement. Ceux qui s'en vont n'y sont déjà plus. */
  items = []
  onChange = () => {}
  onDrop = () => {}
  /** Éléments qui rentrent sous terre. */
  #leaving = []
  /** Éléments retirés, gardés prêts à ressortir ; le plus ancien d'abord. */
  #asleep = []
  /** Tout ce qui se voit, puis la même chose du plus grand au plus petit. */
  #all = []
  #ranked = []
  #fromSea = true
  #anchors = {}
  #held = null
  #release = () => {}
  #queue = Promise.resolve()
  #turn = 0
  #timer = 0
  /** Élément à montrer et disparition à vérifier, une fois les clics terminés. */
  #due = null
  #lost = false
  #boxes = []
  #sight = new Ray()
  #light = matchMedia('(pointer: coarse)').matches || (navigator.deviceMemory ?? 8) < 4

  constructor(scene, rig, surface, root, bird) {
    Object.assign(this, { scene, rig, surface, root, bird })
    this.#drag()
  }

  /** Altitudes comptées depuis la mer ; sinon, chaque relief est posé au sol par son point le plus bas. */
  get fromSea() {
    return this.#fromSea
  }

  set fromSea(on) {
    this.#fromSea = on
    this.#changed()
  }

  #changed() {
    this.#all = [...this.items, ...this.#leaving]
    this.#ranked = [...this.#all].sort((a, b) => this.value(b) - this.value(a))
    this.onChange()
  }

  // --- Ajouter, retirer, ranger ---------------------------------------------

  find(entry) {
    const key = keyOf(entry)
    return this.items.find((i) => i.key === key)
  }

  async add(entry) {
    if (this.find(entry)) return
    if (this.items.length >= MAX_PIECES) throw new Error('plein')
    const item = this.#recall(keyOf(entry)) ?? this.#create(entry)
    item.out = false
    this.items.push(item)
    this.root.append(item.node)
    this.#settle(item)
    this.#due = item
    this.#soon()
    this.#changed()
    item.loading ??= this.#load(item)
    try {
      await item.loading
    } catch (error) {
      // Retiré entre-temps : son échec n'intéresse plus personne.
      const wanted = this.items.includes(item)
      this.#destroy(item)
      if (wanted) throw error
    }
  }

  #create(entry) {
    const node = document.createElement('div')
    node.className = 'measure'
    node.hidden = true
    node.append(document.createElement('b'), document.createElement('small'))
    node.firstChild.textContent = entry.name
    const half = 12 + Math.max(entry.name.length * 5.4, 44)
    return { ...entry, entry, key: keyOf(entry), node, half, low: 0, grow: 0, rise: 0, lon: 0, lat: 0, ready: false, shown: false }
  }

  /** Reprend un élément qui s'en va, ou qui attendait en réserve. */
  #recall(key) {
    for (const list of [this.#leaving, this.#asleep]) {
      const i = list.findIndex((k) => k.key === key)
      if (i >= 0) return list.splice(i, 1)[0]
    }
    return null
  }

  async #load(item) {
    const { type, name, lon, lat, radius, id, keep } = item.entry
    item.built ??= piecePool().run('piece', { type, name, lon, lat, radius, id, keep, light: this.#light })
    const { glb, radius: reach = item.radius, lon: homeLon, lat: homeLat, ...rest } = await item.built
    Object.assign(item, rest, { radius: type === 'landmark' ? item.radius : reach, reach })
    item.height ||= type === 'country' ? 0 : item.high
    // Un seul solide à la fois part vers la carte graphique : deux ajouts rapprochés ne tombent pas sur la même image.
    const turn = this.#queue.then(() => this.#raise(item, glb))
    this.#queue = turn.catch(() => {})
    await turn
    if (this.items.includes(item)) this.#changed()
  }

  async #raise(item, glb) {
    if (item.out || item.gone) {
      // Plus demandé : le morceau construit reste en mémoire, la suite attendra un nouveau clic.
      item.loading = null
      return
    }
    const { model, shader } = await solid(glb, Matrix4.IDENTITY, 0)
    if (item.gone) {
      model.destroy()
      return
    }
    // Ces solides ne reflètent pas le ciel : inutile de le recalculer à chaque déplacement.
    if (model.environmentMapManager) model.environmentMapManager.enabled = false
    Object.assign(item, { model, shader, built: null })
    item.base = this.#base(item)
    this.#pose(item)
    if (item.type === 'country') this.#outline(item)
    this.scene.primitives.add(model)
    await new Promise((done, fail) => {
      item.free = done
      model.readyEvent.addEventListener(() => {
        item.ready = true
        model.show = false
        done()
      })
      model.errorEvent.addEventListener(fail)
    })
  }

  /** Fait rentrer l'élément sous terre. Il quitte la comparaison tout de suite, et l'écran peu après. */
  remove(item) {
    const i = this.items.indexOf(item)
    if (i < 0) return
    const seen = this.#onScreen(item)
    this.items.splice(i, 1)
    item.out = true
    item.goal = null
    if (this.#held?.item === item) this.#release({ pointerId: this.#held.id })
    if (item.grow > 0) this.#leaving.push(item)
    else this.#sleep(item)
    if (this.#due === item) this.#due = this.items.findLast((k) => !k.ready) ?? null
    this.#arrange(item.type, true)
    if (seen) {
      this.#lost = true
      this.#soon()
    }
    this.#changed()
  }

  clear() {
    for (const item of [...this.items]) this.remove(item)
  }

  /** Met l'élément en réserve, invisible, et libère les plus anciens. */
  #sleep(item) {
    Object.assign(item, { grow: 0, rise: 0, shown: false, goal: null, moved: false })
    for (const part of [item.model, item.border, item.ruler]) if (part) part.show = false
    item.node.hidden = true
    item.node.remove()
    this.#asleep.push(item)
    while (this.#asleep.length > (this.#light ? 3 : 6)) this.#destroy(this.#asleep[0])
  }

  #destroy(item) {
    if (item.gone) return
    item.gone = true
    for (const list of [this.items, this.#leaving, this.#asleep]) {
      const i = list.indexOf(item)
      if (i >= 0) list.splice(i, 1)
    }
    item.node.remove()
    for (const part of [item.model, item.border, item.ruler]) if (part) this.scene.primitives.remove(part)
    item.free?.()
    if (this.#all.includes(item)) this.#changed()
  }

  /** Un relief posé couvre le sol : rien ne doit se dessiner au travers. */
  get covers() {
    return this.#all.some((i) => i.type === 'relief' && i.shown)
  }

  #here() {
    const view = this.rig.look()
    const g = Cartographic.fromCartesian(view.target)
    const [lon, lat] = degrees(g)
    return { lon, lat, heading: view.heading, range: view.range }
  }

  /** Choisit où poser un nouvel élément : près des autres, là où l'on était, ou là où l'on est maintenant. */
  #settle(item) {
    const here = this.#here()
    const land = item.type !== 'country'
    const side = land ? 'land' : 'country'
    const row = this.items.filter((i) => (i.type !== 'country') === land)
    const others = row.filter((i) => i !== item)
    const anchor = this.#anchors[side]
    let stay = Boolean(anchor)
    if (land && here.range > FAR) stay &&= others.length > 0
    else if (anchor) {
      // Le visiteur est parti ailleurs depuis : toute la rangée le rejoint.
      const size = Math.max(...row.map((i) => i.radius))
      const away = Math.min(...[anchor, ...Object.values(anchor.at), ...others].map((p) => distance(p.lon, p.lat, here.lon, here.lat)))
      stay = away < (others.length ? size * 8 + here.range * 2 : size * 1.5 + here.range * 0.5)
    }
    if (stay) return this.#arrange(item.type)
    this.#anchors[side] = { ...(land && here.range > FAR ? PARIS : here), at: {} }
    for (const type of land ? ['relief', 'landmark'] : ['country']) this.#arrange(type)
  }

  /** Aligne une rangée. `close` : on ne fait que combler un vide, sans toucher à ce que le visiteur a placé lui-même. */
  #arrange(type, close = false) {
    const row = this.items.filter((i) => i.type === type && !(close && i.moved))
    const base = this.#anchors[type === 'country' ? 'country' : 'land']
    if (!row.length || !base) return
    const anchor = type === 'landmark' ? this.#clearing(row, base) : type === 'country' ? { ...base, heading: 0 } : base
    const spots = lineUp(row, anchor, { centred: type === 'country', back: type === 'relief' ? 1500 : 0 })
    const [midLon, midLat] = spots[spots.length >> 1]
    base.at[type] = { lon: midLon, lat: midLat }
    spots.forEach(([lon, lat], i) => {
      const item = row[i]
      item.moved = false
      const far = type !== 'country' && distance(item.lon, item.lat, lon, lat) > Math.max(50000, item.radius * 12)
      if (item.grow && !far) {
        item.goal = { lon, lat }
        return
      }
      // Pas encore sorti, ou trop loin pour glisser jusque-là : il sort de terre à sa nouvelle place.
      Object.assign(item, { lon, lat, goal: null, grow: 0, rise: 0 })
      if (!item.model) return
      item.base = this.#base(item)
      this.#pose(item)
    })
  }

  /** Cherche tout près un terrain dégagé et plat : un monument n'a rien à faire au milieu d'un immeuble. */
  #clearing(row, anchor) {
    // Une rangée plus courte tient forcément là où la précédente tenait.
    const wide = row.reduce((sum, i) => sum + i.radius, 0)
    if (anchor.clear && wide <= anchor.clear.wide) return anchor.clear.spot
    const { city } = this.surface
    let best = anchor
    let least = Infinity
    const began = performance.now()
    for (let i = 0; i < 90; i++) {
      const reach = 75 * Math.sqrt(i)
      let cost = reach * 0.02
      // Plus loin, rien ne peut être meilleur ; et la recherche ne doit jamais retenir une image.
      if (cost >= least || performance.now() - began > 6) break
      const [lon, lat] = travel(anchor.lon, anchor.lat, i * 2.4, reach)
      const place = { ...anchor, lon, lat }
      const spots = lineUp(row, place)
      for (let k = 0; k < spots.length && cost < least; k++) {
        const { radius } = row[k]
        let [low, high] = [Infinity, -Infinity]
        for (let j = 0; j < 9 && cost < least; j++) {
          const at = travel(...spots[k], j * 0.785, j === 8 ? 0 : radius * 0.8)
          if (city?.enabled && city.roofAt(...at) > 0) cost += 8
          const h = this.surface.heightAt(Cartographic.fromDegrees(...at, 0, spot))
          low = Math.min(low, h)
          high = Math.max(high, h)
        }
        cost += (high - low) / Math.max(8, radius * 0.1)
      }
      if (cost < least) [least, best] = [cost, place]
    }
    anchor.clear = { spot: best, wide }
    return best
  }

  /** Fait venir toute la comparaison là où l'on se trouve. */
  bring() {
    const here = this.#here()
    this.#anchors = { land: { ...(here.range > FAR ? PARIS : here), at: {} }, country: { ...here, at: {} } }
    for (const type of TYPES) this.#arrange(type)
    this.show()
  }

  // --- Caméra -----------------------------------------------------------------

  /** Attend la fin d'une série de clics, puis fait au plus un voyage, et seulement s'il est utile. */
  #soon() {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      const due = this.#due
      if (this.bird.active) return this.#forget()
      if (due) {
        const group = this.items.filter((i) => i.type === due.type)
        const place = this.#view(group)
        this.#forget()
        if (this.rig.flying || !this.#suits(group, place)) this.rig.flyTo(place, { circle: false })
      } else if (this.#lost && this.rig.flying) this.#soon()
      else {
        const empty = this.#lost && !this.items.some((i) => this.#onScreen(i))
        this.#forget()
        if (empty) this.show()
      }
    }, PATIENCE)
  }

  #forget() {
    clearTimeout(this.#timer)
    this.#due = null
    this.#lost = false
  }

  /** Points de l'écran où tombent les flancs et le sommet de l'élément, une fois en place. */
  #marks(item) {
    const { camera } = this.scene
    const { lon, lat } = item.goal ?? item
    const country = item.type === 'country'
    const ground = item.base ?? (item.type === 'landmark' ? this.surface.heightAt(Cartographic.fromDegrees(lon, lat, 0, spot)) : 0)
    const foot = Cartesian3.fromDegrees(lon, lat, ground + (country ? 0 : item.height - this.#tall(item)))
    const ends = country
      ? [[camera.rightWC, 0.8], [camera.rightWC, -0.8], [camera.upWC, 0.8], [camera.upWC, -0.8]]
      : [[camera.rightWC, 0.9], [camera.rightWC, -0.9]]
    const points = ends.map(([axis, k]) => Cartesian3.add(foot, Cartesian3.multiplyByScalar(axis, k * item.radius, new Cartesian3()), new Cartesian3()))
    if (!country) points.push(Cartesian3.fromDegrees(lon, lat, ground + item.height))
    const eye = camera.positionWC
    return {
      away: Cartesian3.distance(eye, foot),
      points: points.map((p) => {
        // De l'autre côté de la Terre, un point se projette quand même à l'écran : on l'écarte.
        const behind = country && Cartesian3.dot(p, Cartesian3.subtract(eye, p, local.v)) <= 0
        return (!behind && SceneTransforms.worldToWindowCoordinates(this.scene, p, new Cartesian2())) || null
      }),
    }
  }

  #onScreen(item) {
    const { canvas } = this.scene
    const { away, points } = this.#marks(item)
    const box = { left: 0, right: canvas.clientWidth, top: 0, bottom: canvas.clientHeight }
    return away < item.radius * 1.5 || points.some((p) => framed([p], box))
  }

  /** La vue actuelle montre-t-elle déjà tout ce groupe, à une taille convenable ? */
  #suits(group, place) {
    const { canvas, camera } = this.scene
    const wide = canvas.clientWidth
    const box = { left: wide * (1 - this.#free) + 8, right: wide - 8, top: 50, bottom: canvas.clientHeight - 60 }
    const away = Cartesian3.distance(camera.positionWC, Cartesian3.fromDegrees(place.lon, place.lat))
    return away > place.range * 0.4 && away < place.range * 1.7 && group.every((i) => framed(this.#marks(i).points, box))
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
    this.#forget()
    this.rig.flyTo(this.#view(group), { circle: false })
  }

  /** Vue d'où un groupe se voit en entier. */
  #view(group) {
    const at = group.map((i) => ({ ...(i.goal ?? { lon: i.lon, lat: i.lat }), radius: i.radius, height: this.#tall(i) }))
    return group[0].type === 'country' ? this.#capView(at) : this.#rowView(at, group.every((i) => i.type === 'landmark'))
  }

  #capView(discs) {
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
    return { lon, lat, heading: 0, pitch: -89, range, bare: true }
  }

  #rowView(at, small) {
    const { heading } = this.#anchors.land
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
    return {
      lon: at[0].lon + east / (111320 * Math.cos(at[0].lat * RAD)), lat: at[0].lat + north / 110950, rise: height * 0.36, bare: true,
      heading: CMath.toDegrees(heading), pitch: small ? -9 : -15, range: Math.max(260, range),
    }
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

  /** Altitude où poser l'élément, d'après le sol affiché et ce qui se trouve dessous. */
  #base(item) {
    const offset = this.surface.offset(item.lon, item.lat)
    if (item.type === 'country') {
      // Un petit pays glissé sur un grand se pose dessus au lieu de disparaître dessous.
      let under = 0
      for (const i of this.#all) {
        if (i === item || i.type !== 'country' || !i.ready || i.area <= item.area) continue
        if (distance(i.lon, i.lat, item.lon, item.lat) < i.radius + item.radius) under = Math.max(under, i.base + i.top * i.rise)
      }
      return offset + under
    }
    // Au bord de la mer, l'eau du morceau se confondrait avec celle du globe : on le pose quelques mètres plus haut.
    if (item.type === 'relief' && this.#fromSea) return offset + (item.low < 1 ? 4 + item.radius * 0.0004 : 0)
    const carto = Cartographic.fromDegrees(item.lon, item.lat, 0, spot)
    const ground = this.surface.heightAt(carto)
    if (item.type === 'relief') return ground - item.low
    return Math.max(ground, this.topAt(carto, item) ?? 0)
  }

  #pose(item) {
    item.frame = Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(item.lon, item.lat, item.base, undefined, local.p), undefined, item.frame)
    item.inverse = Matrix4.inverseTransformation(item.frame, item.inverse ?? new Matrix4())
    local.p.x = local.p.y = 0
    local.p.z = -(1 - item.rise) * sink[item.type](item.radius)
    item.place = Matrix4.multiplyByTranslation(item.frame, local.p, item.place ?? new Matrix4())
    item.model.modelMatrix = item.place
    if (item.border) item.border.modelMatrix = item.place
  }

  #outline(item) {
    item.ink = line()
    item.border = this.scene.primitives.add(new PolylineCollection({ modelMatrix: item.place, show: false }))
    for (const flat of item.outline) if (flat.length >= 12) item.border.add({ positions: Cartesian3.unpackArray(flat), loop: true, width: 3, material: item.ink })
  }

  /** Altitude du dessus d'un relief ou d'un monument à cet endroit, ou null. */
  topAt(carto, except) {
    let top = null
    for (const item of this.#all) {
      if (item === except || item.rise < 0.02 || item.type === 'country') continue
      const p = Cartesian3.fromRadians(carto.longitude, carto.latitude, item.base, undefined, local.p)
      const h = this.#over(item, Matrix4.multiplyByPoint(item.inverse, p, p))
      if (h !== null) top = Math.max(top ?? 0, item.base + h * item.rise)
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
    for (const item of this.#all) {
      if (item.type !== 'relief' || item.rise < 0.02) continue
      const t = this.#march(item, ray, steps)
      if (t !== null && (best === null || t < best)) best = t
    }
    return best === null ? undefined : Ray.getPoint(ray, best)
  }

  #march(item, ray, steps) {
    const { o, d } = local
    Matrix4.multiplyByPoint(item.inverse, ray.origin, o)
    Matrix4.multiplyByPointAsVector(item.inverse, ray.direction, d)
    // Hauteur affichée en ce moment : un élément qui sort de terre n'arrête le regard que là où il est déjà.
    const { rise } = item
    const high = item.high * rise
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
      const [p, q] = [(high + 1 - o.z) / d.z, -o.z / d.z]
      from = Math.max(from, Math.min(p, q))
      to = Math.min(to, Math.max(p, q))
    } else if (o.z > high || o.z < 0) return null
    if (!(to > from)) return null
    const below = (t) => {
      const x = o.x + d.x * t
      const y = o.y + d.y * t
      return (o.z + d.z * t) - ((reliefHeight(item, x, y) ?? 0) * rise - (x * x + y * y) / 12742000) <= 0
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
    let relief = false
    for (const item of this.#all) {
      if (!item.shown) continue
      if (item.type === 'relief') relief = true
      if (item.type !== 'country' || item.rise < 0.5) continue
      const p = Matrix4.multiplyByPoint(item.inverse, point, local.p)
      if (p.z > -6371000 && this.#inside(item, p)) return true
    }
    if (!relief) return false
    Cartesian3.clone(eye, this.#sight.origin)
    Cartesian3.normalize(Cartesian3.subtract(point, eye, local.v), this.#sight.direction)
    const hit = this.pick(this.#sight, 40)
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
    const release = this.#release = (e) => {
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
      // Le visiteur reprend la main : plus question de déplacer la vue à sa place.
      if (!hit) return this.#forget()
      canvas.setPointerCapture(e.pointerId)
      controls.enableInputs = false
      hit.item.goal = null
      this.#forget()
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
      held.moved = held.item.moved = true;
      [held.item.lon, held.item.lat] = degrees(g)
    })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, release)
  }

  // --- À chaque image ----------------------------------------------------------

  update(dt) {
    const all = this.#all
    if (!all.length) return
    const { camera, context } = this.scene
    const sun = context.uniformState.sunDirectionWC
    const calm = this.rig.calm ? 100 : 1
    // Tant que rien ne bouge, le sol n'est vérifié que sous un élément par image.
    const busy = Boolean(this.#held) || all.some((i) => i.goal || (i.model && i.grow !== (i.out ? 0 : 1)))
    this.#turn++
    let gone = false
    for (let k = 0; k < all.length; k++) {
      const item = all[k]
      if (!item.ready) continue
      let moved = this.#held?.item === item
      if (item.goal) {
        moved = true
        const t = 1 - Math.exp(-dt * 5)
        const dLon = ((item.goal.lon - item.lon + 540) % 360) - 180
        item.lon += dLon * t
        item.lat += (item.goal.lat - item.lat) * t
        if (distance(item.lon, item.lat, item.goal.lon, item.goal.lat) < Math.max(0.2, item.radius * 1e-5)) {
          item.lon = item.goal.lon
          item.lat = item.goal.lat
          item.goal = null
        }
      }
      // Un pays flotte au-dessus du relief : quand on descend, il se replie avant de boucher le ciel.
      const up = item.type !== 'country' || camera.positionCartographic.height > (item.base + item.top) * 2
      const grow = growth(item.grow, up && !item.out, dt * calm)
      if (grow !== item.grow) {
        item.grow = grow
        item.rise = smoothstep(0, 1, grow)
        item.shader.setUniform('u_grow', item.rise)
        moved = true
      }
      if (item.out && !grow) {
        gone = true
        continue
      }
      if (moved || busy || k === this.#turn % all.length) item.ground = this.#base(item)
      // Le relief se précise, ou le voisin du dessous s'en va : l'élément suit sans sauter.
      const gap = (item.ground ?? item.base) - item.base
      if (Math.abs(gap) > 0.02) {
        item.base += item.rise < 0.05 ? gap : gap * (1 - Math.exp(-dt * 12))
        moved = true
      }
      if (moved) this.#pose(item)
      item.shown = item.rise > 0 && (item.type !== 'country' || camera.positionCartographic.height > (item.base + item.top) * 1.1)
      item.model.show = item.shown
      if (item.shown) item.shader.setUniform('u_sun', localSun(item.frame, sun, (item.sun ??= new Cartesian3())))
      if (!item.border) continue
      const alpha = veil(item.rise)
      item.border.show = item.shown && alpha > 0.01
      if (item.border.show) fade(item.ink, alpha)
    }
    if (!gone) return
    for (const item of all) {
      if (!item.out || item.grow) continue
      this.#leaving.splice(this.#leaving.indexOf(item), 1)
      this.#sleep(item)
    }
    this.#changed()
  }

  /** Règles graduées et étiquettes, recalculées selon l'endroit d'où l'on regarde. */
  draw() {
    if (!this.#ranked.length) return
    const { camera, canvas } = this.scene
    const [wide, tall] = [canvas.clientWidth, canvas.clientHeight]
    const eye = camera.positionWC
    const boxes = this.#boxes
    boxes.length = 0
    for (const item of this.#ranked) {
      const alpha = item.shown && !this.bird.active ? veil(item.rise) : 0
      const live = alpha > 0.01
      if (item.type !== 'country') this.#rule(item, live, alpha)
      let seen = false
      if (live) {
        local.p.x = local.p.y = 0
        local.p.z = (item.type === 'country' ? item.top : item.high) * item.rise
        const head = Matrix4.multiplyByPoint(item.frame, local.p, local.p)
        const far = Cartesian3.distance(eye, head)
        // De très loin, une montagne n'est plus qu'un point : son étiquette s'efface. Un pays, lui, passe derrière l'horizon.
        seen = item.type === 'country'
          ? Cartesian3.dot(Cartesian3.normalize(head, local.v), Cartesian3.subtract(eye, head, local.w)) > 0.05 * far
          : far < Math.max(40000, item.radius * 60)
        seen &&= Boolean(SceneTransforms.worldToWindowCoordinates(this.scene, head, pixel))
        seen &&= pixel.x > 10 && pixel.x < wide - 10 && pixel.y > 40 && pixel.y < tall - 60
      }
      if (item.node.hidden === seen) item.node.hidden = !seen
      if (!seen) continue
      let y = pixel.y - 10
      // Deux étiquettes ne se recouvrent jamais : la plus petite monte d'un cran.
      for (let i = 0; i < 6; i++) {
        if (!boxes.some((b) => Math.abs(b.x - pixel.x) < b.half + item.half && Math.abs(b.y - y) < 50)) break
        y -= 52
      }
      boxes.push({ x: pixel.x, y, half: item.half })
      // On n'écrit dans la page que ce qui a changé.
      const text = this.text(item)
      const opacity = alpha.toFixed(2)
      const place = `translate(${pixel.x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`
      if (item.wroteText !== text) item.node.lastChild.textContent = item.wroteText = text
      if (item.wroteOpacity !== opacity) item.node.style.opacity = item.wroteOpacity = opacity
      if (item.wrotePlace !== place) item.node.style.transform = item.wrotePlace = place
    }
  }

  #rule(item, live, alpha) {
    if (item.ruler) item.ruler.show = live
    if (!live) return
    const tall = this.#tall(item)
    const foot = item.height - tall
    if (item.ruled !== foot) this.#graduate(item, tall, foot)
    fade(item.mark, alpha)
    // La règle se dresse au bord gauche de l'élément, vu d'où l'on est : on tourne son repère, sans la redessiner.
    const r = Matrix4.multiplyByPointAsVector(item.inverse, this.scene.camera.rightWC, local.v)
    const l = Math.hypot(r.x, r.y) || 1
    spin[0] = spin[5] = -r.x / l
    spin[1] = -r.y / l
    spin[4] = -spin[1]
    spin[10] = item.rise
    spin[15] = 1
    Matrix4.multiply(item.frame, spin, item.ruler.modelMatrix)
  }

  /** Trace la règle dans un repère où elle se trouve toujours du côté des x positifs. */
  #graduate(item, tall, foot) {
    item.ruled = foot
    item.mark ??= line()
    item.ruler ??= this.scene.primitives.add(new PolylineCollection())
    item.ruler.removeAll()
    const side = item.reach ?? item.radius
    const edge = side * 1.05
    const stroke = (x0, z0, x1, z1, width) => item.ruler.add({ positions: [new Cartesian3(x0, 0, z0), new Cartesian3(x1, 0, z1)], width, material: item.mark })
    stroke(edge, foot, edge, foot + tall, 3.4)
    stroke(edge, foot + tall, edge + side * 0.09, foot + tall, 2.6)
    const step = tickStep(tall)
    for (let z = step; z < tall; z += step) stroke(edge, foot + z, edge + side * (z % (step * 5) ? 0.035 : 0.06), foot + z, 2.6)
  }
}
