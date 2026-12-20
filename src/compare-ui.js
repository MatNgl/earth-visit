// Le panneau « Tailles réelles » : choisir des éléments, les retrouver, lire leurs proportions.
import { MAX_PIECES } from './compare.js'
import { SIZES } from './data/sizes.js'
import { formatArea, formatHeight, formatRatio } from './lineup.js'
import { searchPlaces } from './search.js'

const $ = (s) => document.querySelector(s)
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
      this.#render()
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
    if (matchMedia('(max-width: 720px)').matches) this.open(false)
    this.start()
    act()
  }

  #add(entry) {
    if (this.compare.items.length >= MAX_PIECES && !this.compare.items.some((i) => i.name === entry.name)) {
      this.hint(`${MAX_PIECES} éléments au maximum. Retirez-en un pour continuer.`)
      return
    }
    const first = !this.compare.items.length
    this.#away(() => {
      this.compare.add(entry).then(
        () => first && this.hint('Faites glisser l’élément pour le déplacer.', 5000),
        () => this.hint(`${entry.name} n’a pas pu être chargé. Réessayez dans un instant.`),
      )
    })
  }

  #row(entry) {
    const li = document.createElement('li')
    const b = button('', () => this.#add(entry))
    const name = document.createElement('span')
    const small = document.createElement('small')
    const size = document.createElement('output')
    name.textContent = entry.name
    small.textContent = entry.where ?? ''
    size.textContent = entry.type === 'country' ? formatArea(entry.area) : entry.height ? formatHeight(entry.height) : ''
    name.append(small)
    b.append(name, size)
    b.setAttribute('aria-pressed', String(this.compare.items.some((i) => i.name === entry.name && i.type === entry.type)))
    li.append(b)
    return li
  }

  #list(entries = SIZES[this.#kind], note = '') {
    for (const b of document.querySelectorAll('#kinds button')) b.setAttribute('aria-pressed', String(b.dataset.kind === this.#kind))
    $('#peak').hidden = this.#kind !== 'relief'
    this.entries = entries
    const list = $('#sizes')
    list.replaceChildren(...entries.map((e) => this.#row(e)))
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
      if (e.key === 'Enter' && this.entries[0]) this.#add(this.entries[0])
    })
  }

  #render() {
    const { compare } = this
    $('#placed').hidden = !compare.items.length
    $('#sea-row').hidden = !compare.items.some((i) => i.type === 'relief')
    const rows = []
    for (const flat of [false, true]) {
      const family = compare.items.filter((i) => (i.type === 'country') === flat).sort((a, b) => compare.value(b) - compare.value(a))
      const top = family[0]
      for (const item of family) {
        const value = compare.value(item)
        const li = document.createElement('li')
        li.classList.toggle('busy', !item.ready)
        const see = button('', () => this.#away(() => compare.show([item])))
        see.title = `Voir ${item.name}`
        const name = document.createElement('b')
        name.textContent = item.name
        const size = document.createElement('output')
        size.textContent = value ? compare.text(item) : 'Chargement'
        const bar = document.createElement('i')
        bar.style.setProperty('--size', String(value && compare.value(top) ? value / compare.value(top) : 0))
        const small = document.createElement('small')
        const ratio = value ? compare.value(top) / value : 1
        if (item !== top && ratio >= 1.05) small.textContent = `${formatRatio(ratio)} fois moins`
        else if (item !== top && value) small.textContent = 'Presque autant'
        else if (family.length > 1) small.textContent = flat ? 'La plus grande surface' : 'La plus grande hauteur'
        see.append(name, size, bar, small)
        const drop = button('', () => compare.remove(item))
        drop.className = 'drop-it'
        drop.setAttribute('aria-label', `Retirer ${item.name}`)
        drop.title = 'Retirer'
        drop.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>'
        li.append(see, drop)
        rows.push(li)
      }
    }
    $('#placed ul').replaceChildren(...rows)
    for (const [i, li] of [...$('#sizes').children].entries()) {
      const e = this.entries[i]
      if (e) li.firstChild.setAttribute('aria-pressed', String(compare.items.some((k) => k.name === e.name && k.type === e.type)))
    }
  }
}
