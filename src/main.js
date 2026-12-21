import '@fontsource-variable/archivo/standard.css'
import './style.css'
import { Cartesian3, Math as CMath } from 'cesium'
import { Bird } from './bird.js'
import { Borders } from './borders.js'
import { City3D } from './city3d.js'
import { Compare } from './compare.js'
import { plainGlass } from './glass.js'
import { createGlobe } from './globe.js'
import { Labels } from './labels.js'
import { Photoreal } from './photoreal.js'
import { HOME, Rig } from './rig.js'
import { Wind } from './sound.js'
import { Surface } from './surface.js'
import { UI } from './ui.js'

/** Lit une position partagée dans l'adresse : #latitude,longitude,distance,cap,inclinaison */
function readLink() {
  const v = location.hash.slice(1).split(',').map(Number)
  if (v.length !== 5 || v.some((n) => !Number.isFinite(n))) return null
  return { lat: v[0], lon: v[1], range: Math.max(160, v[2]), heading: v[3], pitch: v[4] }
}

function boot() {
  const globe = createGlobe(document.querySelector('#globe'), document.querySelector('#credits'))
  const { scene } = globe
  const surface = new Surface(scene)
  const rig = new Rig(globe, surface)
  const bird = new Bird(rig, surface)
  const city = new City3D(scene, surface)
  surface.city = city
  const photoreal = new Photoreal(globe, surface, city)
  const wind = new Wind()
  const borders = new Borders(scene, rig, surface)
  const labels = new Labels(document.querySelector('#pins'), globe, rig, surface, (p) => ui.visit(p))
  const compare = new Compare(scene, rig, surface, document.querySelector('#pins'), bird)
  surface.pieces = compare
  const ui = new UI({ rig, bird, labels, city, wind, globe, photoreal, borders, compare })

  const follow = async () => {
    const link = readLink()
    if (!link) return false
    bird.stop()
    ui.start()
    rig.jump(await rig.viewOf(link))
    return true
  }
  const orbit = () => {
    rig.jump({ target: Cartesian3.fromDegrees(-12, HOME.lat, 0), heading: 0, pitch: -Math.PI / 2, range: 21000000 })
    document.body.classList.remove('started')
    rig.zoomTo(HOME.range)
  }
  orbit()
  if (readLink()) follow()
  addEventListener('hashchange', follow)

  let last = performance.now()
  let dt = 0
  let saved = ''
  let sinceSave = 0
  let pace = 0.016
  let landed = 0
  scene.preUpdate.addEventListener(() => {
    const now = performance.now()
    const raw = (now - last) / 1000
    dt = Math.min(0.1, raw)
    last = now
    rig.update(dt)
    bird.update(dt)
    const c = rig.camera.positionCartographic
    ui.clearance = surface.clearance()
    globe.update(dt, c.height, CMath.toDegrees(c.longitude))
    globe.travelling(rig.flying, dt)
    photoreal.update(c.height)
    city.update(dt)
    compare.update(dt)
    borders.update(dt, bird.active ? bird.above : ui.clearance)
    wind.update(c.height, bird.active ? bird.speed : 12)

    // Sur une machine lente, on réduit la finesse plutôt que la fluidité. Un voyage et les chargements de
    // l'arrivée ne disent rien de la machine : on n'y mesure pas, et on n'y touche pas à la finesse.
    landed = rig.flying ? 0 : landed + dt
    if (landed > 3 && raw < 0.4 && document.visibilityState === 'visible') pace = pace * 0.99 + raw * 0.01
    if (pace > 0.036 && landed > 3) {
      if (!plainGlass()) globe.widget.resolutionScale = Math.max(0.55, globe.widget.resolutionScale * 0.85)
      pace = 0.016
    }

    sinceSave += dt
    if (sinceSave < 1.5 || bird.active || rig.flying) return
    sinceSave = 0
    if (c.height < 2000000) {
      const v = rig.look()
      const g = scene.globe.ellipsoid.cartesianToCartographic(v.target)
      const text = [
        CMath.toDegrees(g.latitude).toFixed(5), CMath.toDegrees(g.longitude).toFixed(5), Math.round(v.range),
        Math.round(CMath.toDegrees(CMath.zeroToTwoPi(v.heading))), Math.round(CMath.toDegrees(v.pitch)),
      ].join(',')
      if (text !== saved) history.replaceState(null, '', `#${(saved = text)}`)
    } else if (saved) {
      saved = ''
      history.replaceState(null, '', location.pathname + location.search)
    }
  })
  scene.postRender.addEventListener(() => {
    labels.update(dt)
    compare.draw()
    ui.update(dt)
  })
  scene.renderError.addEventListener((_, error) => {
    console.error(error)
    ui.hint('Le rendu 3D s’est arrêté. Rechargez la page pour reprendre.', 60000)
  })
  if (import.meta.env.DEV) window.earth = { globe, rig, bird, city, labels, surface, photoreal, borders, compare, ui }
}

try {
  boot()
} catch (error) {
  console.error(error)
  document.querySelector('.intro p:nth-child(2)').textContent =
    'Votre navigateur ne peut pas afficher ce globe. Activez l’accélération graphique (WebGL 2) puis rechargez la page.'
}
