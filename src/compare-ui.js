// Le panneau « Tailles réelles » : choisir des éléments, les retrouver, lire leurs proportions.
import { MAX_PIECES } from './compare.js'
import { SIZES } from './data/sizes.js'
import { formatArea, formatHeight, formatRatio, keyOf } from './lineup.js'
import { searchPlaces } from './search.js'

const $ = (s) => document.querySelector(s)
const small = matchMedia('(max-width: 720px)')
const calm = matchMedia('(prefers-reduced-motion: reduce)')
/** N'écrit que ce qui change : réécrire un texte identique relance quand même la mise en page. */
const write = (node, text) => {
  if (node.textContent !== text) node.textContent = text
}
const button = (text, act) => {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = text
  b.addEventListener('click', act)
  return b
}

export class CompareUI {
  #kind = 'relief'
  #searchId = 0
  /** Lignes affichées : celles du catalogue, dans l'ordre, et celles des éléments posés. */
  #rows = []
  #placed = new Map()

  constructor(compare, { hint, start }) {
    Object.assign(this, { compare, hint, start })
    compare.onChange = () => this.#render()
    for (const b of document.querySelectorAll('#kinds button')) {
      b.addEventListener('click', () => {
        this.#kind = b.dataset.kind
        $('#peak').value = ''
        this.#list()
      })
    }
    $('#from-sea').addEventListener('change', (e) => {
      compare.fromSea = e.target.checked
    })
    $('#see').addEventListener('click', () => this.#away(() => compare.show(this.#kind === 'country' ? compare.items.filter((i) => i.type === 'country') : undefined)))
    $('#bring').addEventListener('click', () => this.#away(() => compare.bring()))
    $('#clear').addEventListener('click', () => compare.clear())
    $('#compare .close').addEventListener('click', () => this.open(false))
    this.#search()
    this.#list()
    this.#render()
  }

  get isOpen() {
    return $('#compare').classList.contains('open')
  }

  open(on) {
    const panel = $('#compare')
    panel.classList.toggle('open', on)
    panel.inert = !on
    $('[data-act=compare]').setAttribute('aria-expanded', String(on))
    document.body.classList.toggle('comparing', on)
  }

  /** Sur un petit écran, le panneau cacherait ce qu'on vient de demander. */
  #away(act) {
    if (small.matches) this.open(false)
    this.start()
    act()
  }

  /** Un clic fait apparaître l'élément, le suivant le fait disparaître, même s'il est encore en chargement. */
  #toggle(entry) {
    const { compare } = this
    const item = compare.find(entry)
    if (item) return compare.remove(item)
    if (compare.items.length >= MAX_PIECES) {
      this.hint(`${MAX_PIECES} éléments au maximum. Retirez-en un pour continuer.`)
      return
    }
    const first = !compare.items.length
    this.#away(() => {
      compare.add(entry).then(
        () => first && compare.find(entry) && this.hint('Faites glisser l’élément pour le déplacer.', 5000),
        () => this.hint(`${entry.name} n’a pas pu être chargé. Réessayez dans un instant.`),
      )
    })
  }

  #row(entry) {
    const li = document.createElement('li')
    const b = button('', () => this.#toggle(entry))
    const name = document.createElement('span')
    const where = document.createElement('small')
    const size = document.createElement('output')
    name.textContent = entry.name
    where.textContent = entry.where ?? ''
    size.textContent = entry.type === 'country' ? formatArea(entry.area) : entry.height ? formatHeight(entry.height) : ''
    name.append(where)
    b.append(name, size)
    li.append(b)
    this.#rows.push({ b, key: keyOf(entry), name: entry.name })
    return li
  }

  /** Coche les éléments demandés. L'état suit le clic, pas le chargement. */
  #mark() {
    for (const { b, key, name } of this.#rows) {
      const item = this.compare.items.find((i) => i.key === key)
      const state = item ? (item.ready ? 'on' : 'busy') : 'off'
      if (b.dataset.state === state) continue
      b.dataset.state = state
      b.setAttribute('aria-pressed', String(Boolean(item)))
      b.setAttribute('aria-busy', String(state === 'busy'))
      b.setAttribute('aria-label', `${item ? 'Retirer' : 'Afficher'} ${name}`)
    }
  }

  #list(entries = SIZES[this.#kind], note = '') {
    for (const b of document.querySelectorAll('#kinds button')) b.setAttribute('aria-pressed', String(b.dataset.kind === this.#kind))
    $('#peak').hidden = this.#kind !== 'relief'
    this.entries = entries
    const list = $('#sizes')
    this.#rows = []
    list.replaceChildren(...entries.map((e) => this.#row(e)))
    this.#mark()
    if (!note && this.#kind === 'country') note = 'Contours de Natural Earth : territoires administrés de fait.'
    if (!note) return
    const li = document.createElement('li')
    li.className = 'note'
    li.textContent = note
    list.append(li)
  }

  #search() {
    const input = $('#peak')
    let timer
    const look = async () => {
      const q = input.value.trim()
      const id = ++this.#searchId
      if (q.length < 2) return this.#list()
      const found = await searchPlaces(q)
      if (id !== this.#searchId || this.#kind !== 'relief') return
      if (!found) return this.#list([], 'La recherche ne répond pas. Réessayez dans un instant.')
      // Un pays ou une région ne tient pas dans un morceau de relief.
      const places = found.filter((p) => p.range < 60000).slice(0, 7).map((p) => ({
        type: 'relief', name: p.name, where: p.country, lat: p.lat, lon: p.lon, height: 0, radius: p.kind === 'peak' ? 7000 : 5000,
      }))
      this.#list(places, places.length ? '' : 'Aucun relief trouvé. Essayez un autre nom.')
    }
    input.addEventListener('input', () => {
      clearTimeout(timer)
      timer = setTimeout(look, 300)
    })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.repeat && this.entries[0]) this.#toggle(this.entries[0])
    })
  }

  /** Ligne d'un élément posé. Elle vit autant que lui : sa barre s'anime au lieu d'être redessinée. */
  #line(item) {
    const { compare } = this
    const li = document.createElement('li')
    const see = button('', () => this.#away(() => compare.show([item])))
    see.title = `Voir ${item.name}`
    const [name, size, bar, note] = ['b', 'output', 'i', 'small'].map((tag) => document.createElement(tag))
    name.textContent = item.name
    see.append(name, size, bar, note)
    const drop = button('', () => {
      // Le clavier ne doit pas se retrouver nulle part quand sa ligne disparaît.
      const next = (li.nextElementSibling ?? li.previousElementSibling)?.lastChild ?? $('#kinds button')
      if (document.activeElement === drop) next.focus({ preventScroll: true })
      compare.remove(item)
    })
    drop.className = 'drop-it'
    drop.setAttribute('aria-label', `Retirer ${item.name}`)
    drop.title = 'Retirer'
    drop.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>'
    li.append(see, drop)
    return { li, size, bar, note }
  }

  #render() {
    const { compare } = this
    const { items } = compare
    const box = $('#placed')
    const list = box.querySelector('ul')
    const before = new Map([...this.#placed.values()].map(({ li }) => [li, li.offsetTop]))
    // Sur un petit écran, le bloc change de hauteur : la ligne qu'on vient de toucher doit rester sous le doigt.
    const sizes = $('#sizes')
    const held = small.matches && this.isOpen ? sizes.offsetTop : null

    box.classList.toggle('empty', !items.length)
    $('#sea-row').hidden = !items.some((i) => i.type === 'relief')
    const order = []
    for (const flat of [false, true]) {
      const family = items.filter((i) => (i.type === 'country') === flat).sort((a, b) => compare.value(b) - compare.value(a))
      const most = family.length ? compare.value(family[0]) : 0
      family.forEach((item, rank) => {
        let row = this.#placed.get(item)
        if (!row) this.#placed.set(item, (row = this.#line(item)))
        order.push(row.li)
        const value = compare.value(item)
        const ratio = value ? most / value : 1
        row.li.classList.toggle('busy', !item.ready)
        write(row.size, value ? compare.text(item) : 'Chargement')
        row.bar.style.setProperty('--size', String(value && most ? value / most : 0))
        let note = ''
        if (rank && ratio >= 1.05) note = `${formatRatio(ratio)} fois moins`
        else if (rank && value) note = 'Presque autant'
        else if (family.length > 1) note = flat ? 'La plus grande surface' : 'La plus grande hauteur'
        write(row.note, note)
      })
    }
    for (const [item, { li }] of this.#placed) {
      if (items.includes(item)) continue
      li.remove()
      this.#placed.delete(item)
    }
    order.forEach((li, i) => list.children[i] !== li && list.insertBefore(li, list.children[i] ?? null))
    if (held !== null) sizes.scrollTop += sizes.offsetTop - held
    if (this.isOpen && !calm.matches) this.#slide(order, before)
    this.#mark()
  }

  /** Les lignes glissent vers leur nouvelle place ; les nouvelles se posent en fondu. */
  #slide(order, before) {
    for (const li of order) {
      const was = before.get(li)
      if (was === undefined) {
        li.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' })
        const list = li.parentNode
        // La liste sert de repère à ses lignes : offsetTop s'y compte déjà.
        const [top, end] = [li.offsetTop, li.offsetTop + li.offsetHeight]
        if (top < list.scrollTop || end > list.scrollTop + list.clientHeight) list.scrollTo({ top: top - 20, behavior: 'smooth' })
      } else if (was !== li.offsetTop) {
        li.animate([{ transform: `translateY(${was - li.offsetTop}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' })
      }
    }
  }
}
