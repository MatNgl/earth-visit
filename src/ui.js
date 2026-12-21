// L'interface : recherche, escales, altimètre, réglages.
import { Math as CMath } from 'cesium'
import { CompareUI } from './compare-ui.js'
import { CITIES, STOPS } from './data/places.js'
import { clamp, distance, formatAltitude, formatCoords } from './geo.js'
import { liquidGlass, moveDrop } from './glass.js'
import { Photoreal } from './photoreal.js'
import { matches, merge, plain, recall, samePlace, searchPlaces } from './search.js'

const $ = (s) => document.querySelector(s)
const LOW = 60
const HIGH = 20000000
const span = Math.log(HIGH / LOW)
const toScale = (h) => clamp(Math.log(Math.max(h, 1) / LOW) / span, 0, 1)
const MARKS = [['Orbite', 12000000], ['Station spatiale', 408000], ['Avion de ligne', 11000], ['Oiseau', 350]]

const LIMITS = 'earth-visit:limites'

/** N'écrit dans la page que ce qui a changé : une écriture inutile relance quand même un calcul de style. */
const write = (el, text) => {
  if (el.written !== text) el.textContent = el.written = text
}

export class UI {
  clearance = HIGH
  #since = 1
  #hintTimer
  #place = null
  #goal = null
  /** Retour à la vue du monde en cours : plus aucun lieu à nommer. */
  #leaving = false
  #warmTimer
  #nameTimer
  #drawn = {}
  #el = Object.fromEntries(['altitude', 'scale', 'compass', 'coords', 'region', 'place'].map((id) => [id, $(`#${id}`)]))
  #where = $('.where')
  #needle = $('.needle')
  #level = $('.level')
  #circle = $('[data-act=circle]')
  #tall = 0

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
        this.#goal = null
        this.#name(null)
        this.#leaving = true
        rig.goHome().then(() => (this.#leaving = false))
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
    this.bird.stop()
    this.start()
    this.#panel(false)
    clearTimeout(this.#warmTimer)
    const peak = place.kind === 'peak'
    const view = place.view ?? {
      lon: place.lon, lat: place.lat, heading: CMath.toDegrees(this.rig.look().heading),
      pitch: peak ? -16 : -28, range: peak ? 3600 : (place.range ?? 2200),
    }
    // L'altitude déjà connue d'une ville évite une correction en route.
    const trip = this.rig.flyTo({ h: place.h, ...view })
    this.#goal = place
    // Le nom d'une recherche passée ne doit pas rester quand on part ailleurs.
    if ($('#q').value !== place.name) $('#q').value = ''
    // Tout ce qui oblige à recalculer la page se fait maintenant, avant la première image du vol.
    this.#name(place)
    this.city.goal = [view.lon, view.lat]
    this.labels.aim(place)
    this.globe.warm(view.lon, view.lat)
    trip.then((arrived) => arrived && (this.city.goal = null))
  }

  /** Précharge une destination si l'on s'y attarde : balayer une liste ne lance pas des centaines de requêtes. */
  #warm(place, ms) {
    clearTimeout(this.#warmTimer)
    const { lon, lat } = place.view ?? place
    this.#warmTimer = setTimeout(() => this.globe.warm(lon, lat), ms)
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
      b.addEventListener('pointerenter', () => this.#warm(place, 90))
      b.addEventListener('pointerleave', () => clearTimeout(this.#warmTimer))
      nav.append(b)
    }
    this.stops = [...nav.querySelectorAll('button')]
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
    new ResizeObserver(() => {
      this.#tall = scale.clientHeight
      this.#drawn.rise = null
    }).observe(scale)
    // L'aiguille et le niveau glissent sans changer de taille : rien à remettre en page pendant un vol.
    this.#needle.style.bottom = '0'
    Object.assign(this.#level.style, { top: '6px', height: 'auto' })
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
    const last = document.createElement('li')
    const note = document.createElement('p')
    const rows = []
    let items = []
    let fresh = 0
    let active = -1
    let moved = false
    let timer
    let request
    /** Texte validé avant l'arrivée de sa réponse : on partira dès qu'elle est là. */
    let eager = ''
    last.append(note)
    last.hidden = true
    list.append(last)

    const cancel = () => {
      clearTimeout(timer)
      request?.abort()
      request = null
      eager = ''
    }
    const close = () => {
      list.classList.remove('open')
      active = -1
    }
    const mark = (i) => {
      active = i
      rows.forEach(({ b }, k) => b.classList.toggle('on', k === i))
      if (items[i]) this.#warm(items[i], 220)
    }
    const choose = (place) => {
      cancel()
      input.value = place.name
      input.blur()
      close()
      this.visit(place)
    }
    const row = (i) => {
      if (rows[i]) return rows[i]
      const li = document.createElement('li')
      const b = document.createElement('button')
      b.type = 'button'
      b.tabIndex = -1
      const name = document.createElement('span')
      const small = document.createElement('small')
      b.append(name, small)
      b.addEventListener('pointerdown', (e) => e.preventDefault())
      b.addEventListener('pointerenter', () => items[i] && this.#warm(items[i], 120))
      b.addEventListener('click', () => items[i] && choose(items[i]))
      li.append(b)
      return (rows[i] = { li, b, name, small })
    }
    /**
     * Les `sure` premiers lieux répondent au texte tapé ; les suivants, restés de la lettre d'avant, gardent la
     * liste en place jusqu'à la réponse. Les lignes sont réécrites, jamais recréées : rien ne clignote.
     */
    const show = (found, sure = found.length, message = '') => {
      const kept = moved ? items[active] : null
      items = found
      fresh = sure
      found.forEach((p, i) => {
        const { li, b, name, small } = row(i)
        write(name, p.name)
        write(small, p.country ?? '')
        b.classList.toggle('old', i >= sure)
        if (!li.parentNode) list.insertBefore(li, last)
      })
      for (const { li } of rows.slice(found.length)) li.remove()
      write(note, message)
      last.hidden = !message
      list.classList.toggle('open', Boolean(found.length || message))
      const again = kept ? found.slice(0, sure).findIndex((p) => samePlace(p, kept)) : -1
      mark(again >= 0 ? again : sure ? 0 : -1)
    }

    const cities = CITIES.map((c) => [plain(c.name), c])
    const near = (q) => cities.filter(([name]) => name.startsWith(plain(q))).slice(0, 4).map(([, c]) => c)
    const answer = (q, remote) => {
      const found = merge([near(q), remote])
      show(found, found.length, found.length ? '' : 'Aucun lieu trouvé. Essayez un autre nom.')
    }
    const lookUp = async (q) => {
      clearTimeout(timer)
      const mine = (request = new AbortController())
      const remote = await searchPlaces(q, mine.signal)
      if (request !== mine) return
      request = null
      if (remote) answer(q, remote)
      else if (!fresh) show([], 0, 'La recherche ne répond pas. Réessayez dans un instant.')
      if (eager && fresh) choose(items[0])
      eager = ''
    }
    input.addEventListener('input', () => {
      cancel()
      moved = false
      const q = input.value.trim()
      if (q.length < 2) return close()
      const before = recall(q)
      if (before) return answer(q, before)
      const sure = merge([near(q), items.filter((p) => matches(p, q))])
      show(merge([sure, items]), sure.length)
      timer = setTimeout(() => lookUp(q), 260)
    })
    // Revenir à la recherche, c'est vouloir un autre lieu : la prochaine lettre remplace l'ancien nom.
    input.addEventListener('focus', () => setTimeout(() => input.select()))
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (!fresh || !list.classList.contains('open')) return
        moved = true
        mark((active + (e.key === 'ArrowDown' ? 1 : -1) + fresh) % fresh)
      } else if (e.key === 'Escape') {
        cancel()
        close()
        input.blur()
      }
    })
    input.form.addEventListener('submit', (e) => {
      e.preventDefault()
      const q = input.value.trim()
      if (items[active]) return choose(items[active])
      if (q.length < 2) return
      // Touche Entrée plus rapide que le réseau : on demande tout de suite et on part à la réponse.
      if (!request) lookUp(q)
      eager = q
    })
    input.addEventListener('blur', () => setTimeout(() => document.activeElement !== input && close(), 120))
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

  /** Change le nom affiché : l'ancien s'efface, le cadre prend sa nouvelle taille sans être vu, le nouveau paraît. */
  #name(place) {
    if (place === this.#place) return
    const before = this.#place
    this.#place = place
    clearTimeout(this.#nameTimer)
    this.#where.classList.remove('on')
    if (place) {
      this.#nameTimer = setTimeout(() => {
        write(this.#el.place, place.name)
        write(this.#el.region, this.#region(place))
        write(this.#el.coords, this.#position(place))
        this.#where.classList.add('on')
      }, before && !this.rig.calm ? 240 : 0)
    }
    const active = this.stops.find((b) => b.place === place)
    for (const b of this.stops) b.classList.toggle('on', b === active)
    moveDrop($('.drop'), active, this.rig.calm)
    active?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }

  /** Avec les limites affichées, on précise la commune réellement survolée quand ce n'est pas celle du titre. */
  #region(place) {
    const commune = this.rig.flying ? null : this.borders.commune
    return [commune && commune !== place.name ? `Commune : ${commune}` : '', place.country ?? ''].filter(Boolean).join(', ')
  }

  /** En voyage, les coordonnées affichées sont déjà celles de l'arrivée : elles défileraient trop vite. */
  #position(place) {
    if (this.rig.flying) return formatCoords(place.lon, place.lat)
    const c = this.rig.camera.positionCartographic
    return formatCoords(CMath.toDegrees(c.longitude), CMath.toDegrees(c.latitude))
  }

  update(dt) {
    const drawn = this.#drawn
    const el = this.#el
    const above = this.bird.active ? this.bird.above : this.clearance
    const t = toScale(above)
    const rise = Math.round((17 + t * (this.#tall - 34)) * 4) / 4
    if (rise !== drawn.rise) {
      drawn.rise = rise
      this.#needle.style.transform = `translateY(${-rise}px)`
      this.#level.style.clipPath = `inset(${clamp(this.#tall - 20 - rise, 0, this.#tall - 46)}px 0 0 round 17px)`
    }
    const turn = -Math.round(CMath.toDegrees(this.rig.heading) * 5) / 5
    if (turn !== drawn.turn) el.compass.style.rotate = `${(drawn.turn = turn)}deg`
    this.#since += dt
    if (this.#since < 0.15) return
    this.#since = 0

    const height = formatAltitude(above)
    if (height !== drawn.height) {
      drawn.height = height
      write(el.altitude, height)
      el.scale.setAttribute('aria-valuenow', Math.round(t * 100))
      el.scale.setAttribute('aria-valuetext', height)
    }
    const close = this.marks.reduce((a, b) => (Math.abs(b.at - t) < Math.abs(a.at - t) ? b : a))
    if (close !== drawn.close) {
      drawn.close?.el.classList.remove('on')
      close.el.classList.add('on')
      drawn.close = close
    }
    const { circling, flying } = this.rig
    if (circling !== drawn.circling) this.#circle.setAttribute('aria-pressed', String((drawn.circling = circling)))
    // En voyage, la destination est déjà affichée : rien d'autre à chercher sous la caméra.
    if (flying && (this.#goal || this.#leaving)) return

    const c = this.rig.camera.positionCartographic
    let lon = CMath.toDegrees(c.longitude)
    let lat = CMath.toDegrees(c.latitude)
    if (!this.bird.active && !flying && above < 400000) {
      const g = this.globe.scene.globe.ellipsoid.cartesianToCartographic(this.rig.look().target)
      if (g) [lon, lat] = [CMath.toDegrees(g.longitude), CMath.toDegrees(g.latitude)]
    }
    // Après un vol vers Dubaï, le titre reste « Dubaï » même au-dessus d'un de ses quartiers.
    if (this.#goal && distance(lon, lat, this.#goal.lon, this.#goal.lat) > 14000) this.#goal = null
    const place = above < 70000 ? (this.#goal ?? this.labels.nearest(lon, lat, above)) : null
    if (place !== this.#place) return this.#name(place)
    if (!place || !this.#where.classList.contains('on')) return
    if (!flying) write(el.coords, this.#position(place))
    const region = this.#region(place)
    if (region === el.region.written) return
    write(el.region, region)
    if (!this.rig.calm) el.region.animate([{ opacity: 0 }, { opacity: 1 }], 350)
  }
}
