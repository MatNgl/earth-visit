// L'interface : recherche, escales, altimètre, réglages.
import { Math as CMath } from 'cesium'
import { CompareUI } from './compare-ui.js'
import { CITIES, STOPS } from './data/places.js'
import { clamp, distance, formatAltitude, formatCoords } from './geo.js'
import { liquidGlass, moveDrop } from './glass.js'
import { Photoreal } from './photoreal.js'
import { searchPlaces } from './search.js'

const $ = (s) => document.querySelector(s)
const LOW = 60
const HIGH = 20000000
const span = Math.log(HIGH / LOW)
const toScale = (h) => clamp(Math.log(Math.max(h, 1) / LOW) / span, 0, 1)
const MARKS = [['Orbite', 12000000], ['Station spatiale', 408000], ['Avion de ligne', 11000], ['Oiseau', 350]]

const LIMITS = 'earth-visit:limites'

const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export class UI {
  clearance = HIGH
  onVisit = () => {}
  #since = 1
  #hintTimer
  #place = null
  #goal = null
  #searchId = 0

  constructor({ rig, bird, labels, city, wind, globe, photoreal, borders, compare }) {
    Object.assign(this, { rig, bird, labels, city, wind, globe, photoreal, borders })
    this.sizes = new CompareUI(compare, { hint: (...a) => this.hint(...a), start: () => this.start() })
    this.#stops()
    this.#gauge()
    this.#search()
    this.#settings()

    const acts = {
      home: () => {
        bird.stop()
        rig.touch()
        rig.zoomTo(15500000)
      },
      in: () => rig.zoomBy(-0.9),
      out: () => rig.zoomBy(0.9),
      north: () => rig.tweenTo({ heading: 0 }),
      tilt: () => rig.toggleTilt(),
      circle: () => rig.circle(),
      bird: () => {
        this.start()
        if (bird.active) bird.stop()
        else bird.start()
      },
      settings: () => this.#panel(!$('#settings').classList.contains('open')),
      compare: () => {
        this.#panel(false)
        this.sizes.open(!this.sizes.isOpen)
      },
    }
    for (const b of document.querySelectorAll('[data-act]')) b.addEventListener('click', () => acts[b.dataset.act](b))

    rig.onInput = () => {
      this.start()
      city.goal = null
    }
    globe.scene.canvas.addEventListener('pointerdown', () => this.#panel(false))
    liquidGlass()
    const touch = matchMedia('(pointer: coarse)').matches
    bird.onChange = (on) => {
      document.body.classList.toggle('flying-bird', on)
      if (on) this.sizes.open(false)
      const b = $('[data-act=bird]')
      b.setAttribute('aria-pressed', String(on))
      b.querySelector('span').textContent = on ? 'Arrêter le vol' : 'Voler'
      if (on) this.hint(touch ? 'Glissez le doigt pour vous diriger' : 'Dirigez à la souris ou aux flèches. Maj pour accélérer, Échap pour arrêter.', 7000)
    }
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.sizes.isOpen && !bird.active) this.sizes.open(false)
      if (e.target.closest?.('input, [role=slider]') || bird.active) return
      if (e.key === '+' || e.key === '=') rig.zoomBy(-0.7)
      else if (e.key === '-') rig.zoomBy(0.7)
      else if (e.key === '/') {
        e.preventDefault()
        $('#q').focus()
      }
    })
  }

  #panel(open) {
    const panel = $('#settings')
    if (open && matchMedia('(max-width: 720px)').matches) this.sizes.open(false)
    panel.classList.toggle('open', open)
    panel.inert = !open
    $('[data-act=settings]').setAttribute('aria-expanded', String(open))
  }

  start() {
    document.body.classList.add('started')
  }

  hint(text, ms = 4000) {
    const el = $('#hint')
    el.textContent = text
    el.classList.add('on')
    clearTimeout(this.#hintTimer)
    this.#hintTimer = setTimeout(() => el.classList.remove('on'), ms)
  }

  visit(place) {
    this.onVisit()
    document.body.classList.remove('warming')
    this.bird.stop()
    this.start()
    this.#panel(false)
    const peak = place.kind === 'peak'
    const view = place.view ?? {
      lon: place.lon, lat: place.lat, heading: CMath.toDegrees(this.rig.look().heading),
      pitch: peak ? -16 : -28, range: peak ? 3600 : (place.range ?? 2200),
    }
    const trip = this.rig.flyTo(view)
    this.#goal = place
    this.city.goal = [view.lon, view.lat]
    this.labels.aim(place)
    this.globe.warm(view.lon, view.lat)
    trip.then((arrived) => arrived && (this.city.goal = null))
  }

  #stops() {
    const nav = $('#stops .rail')
    for (const place of STOPS) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = place.name
      b.place = place
      b.addEventListener('click', () => this.visit(place))
      // Dès que l'on hésite sur un nom, la destination commence à se charger.
      b.addEventListener('pointerenter', () => this.globe.warm(place.view.lon, place.view.lat))
      nav.append(b)
    }
    nav.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) nav.scrollLeft += e.deltaY
    }, { passive: true })
  }

  #gauge() {
    const scale = $('#scale')
    this.marks = MARKS.map(([name, h]) => {
      const el = document.createElement('span')
      el.textContent = name
      el.style.bottom = `calc(17px + (100% - 34px) * ${toScale(h).toFixed(4)})`
      scale.append(el)
      return { el, at: toScale(h) }
    })
    const go = (e) => {
      const r = scale.getBoundingClientRect()
      const t = clamp((r.bottom - 17 - e.clientY) / (r.height - 34), 0, 1)
      this.rig.zoomTo(LOW * Math.exp(t * span))
    }
    scale.addEventListener('pointerdown', (e) => {
      if (this.bird.active) return
      this.rig.touch()
      scale.setPointerCapture(e.pointerId)
      go(e)
    })
    scale.addEventListener('pointermove', (e) => scale.hasPointerCapture(e.pointerId) && go(e))
    scale.addEventListener('keydown', (e) => {
      const k = { ArrowUp: 0.6, ArrowDown: -0.6, PageUp: 2, PageDown: -2 }[e.key]
      if (!k || this.bird.active) return
      e.preventDefault()
      this.rig.zoomBy(k)
    })
  }

  #search() {
    const input = $('#q')
    const list = $('#results')
    let items = []
    let active = -1
    const close = () => {
      list.classList.remove('open')
      active = -1
    }
    const mark = (i) => {
      active = i
      list.querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', k === i))
    }
    const choose = (place) => {
      input.value = place.name
      input.blur()
      close()
      this.visit(place)
    }
    const show = (found, note) => {
      items = found
      list.replaceChildren(...found.map((p) => {
        const li = document.createElement('li')
        const b = document.createElement('button')
        b.type = 'button'
        b.tabIndex = -1
        const small = document.createElement('small')
        small.textContent = p.country ?? ''
        b.append(p.name, small)
        b.addEventListener('pointerdown', (e) => e.preventDefault())
        b.addEventListener('click', () => choose(p))
        li.append(b)
        return li
      }))
      if (note) {
        const li = document.createElement('li')
        const p = document.createElement('p')
        p.textContent = note
        li.append(p)
        list.append(li)
      }
      list.classList.toggle('open', Boolean(found.length || note))
      if (found.length) mark(0)
    }
    const lookUp = async (q, id, local) => {
      const remote = await searchPlaces(q)
      if (id !== this.#searchId) return
      if (!remote) {
        if (!local.length) show([], 'La recherche ne répond pas. Réessayez dans un instant.')
        return
      }
      const fresh = remote.filter((p) => !local.some((c) => plain(c.name) === plain(p.name) && Math.hypot(c.lat - p.lat, c.lon - p.lon) < 0.5))
      const found = [...local, ...fresh].slice(0, 8)
      show(found, found.length ? '' : 'Aucun lieu trouvé. Essayez un autre nom.')
    }
    let timer
    input.addEventListener('input', () => {
      clearTimeout(timer)
      const q = input.value.trim()
      const id = ++this.#searchId
      if (q.length < 2) return close()
      const local = CITIES.filter((c) => plain(c.name).startsWith(plain(q))).slice(0, 4)
      show(local)
      timer = setTimeout(() => lookUp(q, id, local), 260)
    })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (items.length) mark((active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length)
      } else if (e.key === 'Escape') {
        close()
        input.blur()
      }
    })
    input.form.addEventListener('submit', (e) => {
      e.preventDefault()
      if (items[active]) choose(items[active])
    })
    input.addEventListener('blur', () => setTimeout(close, 120))
  }

  #settings() {
    $('#hour').addEventListener('input', (e) => {
      const h = Number(e.target.value)
      this.globe.setHour(h)
      $('#hour-out').textContent = `${Math.floor(h)} h ${String(Math.round((h % 1) * 60) % 60).padStart(2, '0')}`
    })
    $('#names').addEventListener('change', (e) => (this.labels.visible = e.target.checked))
    const limits = $('#borders')
    limits.checked = this.borders.enabled = localStorage.getItem(LIMITS) !== 'non'
    limits.addEventListener('change', () => {
      this.borders.enabled = limits.checked
      localStorage.setItem(LIMITS, limits.checked ? 'oui' : 'non')
    })
    $('#city').addEventListener('change', (e) => (this.city.enabled = e.target.checked))
    $('#sound').addEventListener('change', () => this.wind.toggle())

    const state = $('#ion-state')
    const token = $('#token')
    const button = $('#ion button')
    const enable = async (value) => {
      state.textContent = 'Connexion en cours'
      try {
        await this.photoreal.enable(value)
        state.textContent = 'Actif sous 90 km d’altitude.'
        token.value = ''
        button.textContent = 'Retirer'
      } catch {
        this.photoreal.disable()
        state.textContent = 'Jeton refusé. Vérifiez qu’il donne accès à « Google Photorealistic 3D Tiles ».'
      }
    }
    $('#ion').addEventListener('submit', (e) => {
      e.preventDefault()
      if (token.value.trim()) enable(token.value.trim())
      else if (this.photoreal.tileset) {
        this.photoreal.disable({ forget: true })
        state.textContent = ''
        button.textContent = 'Activer'
      } else token.focus()
    })
    const saved = Photoreal.savedToken()
    if (saved) enable(saved)
  }

  update(dt) {
    const above = this.bird.active ? this.bird.above : this.clearance
    const t = toScale(above)
    const rise = 17 + t * ($('#scale').clientHeight - 34)
    $('.needle').style.bottom = `${rise}px`
    $('.level').style.height = `${rise + 8}px`
    $('#compass').style.rotate = `${-CMath.toDegrees(this.rig.heading)}deg`
    this.#since += dt
    if (this.#since < 0.15) return
    this.#since = 0
    $('#altitude').textContent = formatAltitude(above)
    const scale = $('#scale')
    scale.setAttribute('aria-valuenow', Math.round(t * 100))
    scale.setAttribute('aria-valuetext', formatAltitude(above))
    const close = this.marks.reduce((a, b) => (Math.abs(b.at - t) < Math.abs(a.at - t) ? b : a))
    for (const m of this.marks) m.el.classList.toggle('on', m === close)
    $('[data-act=circle]').setAttribute('aria-pressed', String(this.rig.circling))
    document.body.classList.toggle('in-space', above > 3000000)

    const c = this.rig.camera.positionCartographic
    let lon = CMath.toDegrees(c.longitude)
    let lat = CMath.toDegrees(c.latitude)
    $('#coords').textContent = formatCoords(lon, lat)
    if (!this.bird.active && above < 400000) {
      const g = this.globe.scene.globe.ellipsoid.cartesianToCartographic(this.rig.look().target)
      if (g) [lon, lat] = [CMath.toDegrees(g.longitude), CMath.toDegrees(g.latitude)]
    }
    // Après un vol vers Dubaï, le titre reste « Dubaï » même au-dessus d'un de ses quartiers.
    if (this.#goal && !this.rig.flying && distance(lon, lat, this.#goal.lon, this.#goal.lat) > 14000) this.#goal = null
    const place = this.rig.flying && this.#goal ? this.#goal : above < 70000 ? (this.#goal ?? this.labels.nearest(lon, lat, above)) : null
    // Avec les limites affichées, on précise la commune réellement survolée quand ce n'est pas celle du titre.
    const { commune } = this.borders
    const where = [commune && commune !== place?.name ? `Commune : ${commune}` : '', place?.country ?? ''].filter(Boolean).join(', ')
    if (place && $('#region').textContent !== where) $('#region').textContent = where
    if (place === this.#place) return
    this.#place = place
    $('.where').classList.toggle('on', Boolean(place))
    if (place) {
      $('#place').textContent = place.name
      $('#region').textContent = where
    }
    let active = null
    for (const b of document.querySelectorAll('#stops button')) {
      const on = b.place === place
      b.classList.toggle('on', on)
      if (on) active = b
    }
    moveDrop($('.drop'), active, this.rig.calm)
    active?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }
}
