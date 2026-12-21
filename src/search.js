// Recherche d'un lieu : Photon (villes, rues, sommets), puis Open-Meteo (villes) si Photon ne répond pas.
const RANGES = { country: 1500000, state: 250000, county: 40000, house: 900, street: 900 }
const KEPT = 80

const label = (...parts) => [...new Set(parts.filter(Boolean))].join(', ')

/** Texte comparable : sans accent, sans majuscule, sans trait d'union ni apostrophe. */
export const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[-'’\s]+/g, ' ').trim()

/** Vrai si chaque mot tapé commence un mot du nom ou de la région. */
export function matches(place, query) {
  const words = plain(`${place.name} ${place.country ?? ''}`).split(/[ ,]+/)
  return plain(query).split(/[ ,]+/).every((q) => words.some((w) => w.startsWith(q)))
}

export const samePlace = (a, b) => a === b || (plain(a.name) === plain(b.name) && Math.hypot(a.lat - b.lat, a.lon - b.lon) < 0.5)

/** Réunit plusieurs listes sans doublon, la première ayant priorité. */
export function merge(lists, max = 8) {
  const out = []
  for (const p of lists.flat()) {
    if (out.length >= max) break
    if (!out.some((o) => samePlace(o, p))) out.push(p)
  }
  return out
}

async function ask(url, signal) {
  const late = AbortSignal.timeout(2500)
  const stop = new AbortController()
  for (const s of [late, signal]) s?.addEventListener('abort', () => stop.abort(), { once: true })
  const res = await fetch(url, { signal: stop.signal })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}

async function photon(q, signal) {
  const { features } = await ask(`https://photon.komoot.io/api/?lang=fr&limit=7&q=${encodeURIComponent(q)}`, signal)
  return features.map(({ properties: p, geometry: { coordinates: [lon, lat] } }) => {
    const name = p.name ?? [p.housenumber, p.street].filter(Boolean).join(' ')
    return {
      name, lon, lat, country: label(...[p.city, p.state, p.country].filter((v) => v !== name)),
      kind: p.osm_value === 'peak' ? 'peak' : 'place', range: RANGES[p.type] ?? 2300,
    }
  })
}

async function openMeteo(q, signal) {
  const { results = [] } = await ask(`https://geocoding-api.open-meteo.com/v1/search?count=7&language=fr&name=${encodeURIComponent(q)}`, signal)
  return results.map((p) => ({
    name: p.name, lon: p.longitude, lat: p.latitude, country: label(p.admin1, p.country), kind: 'place',
    range: p.feature_code === 'PCLI' ? 1500000 : 2300,
  }))
}

/** Après un échec, Photon est laissé en paix un moment : lui seul connaît les rues, on y revient donc. */
let restUntil = 0
const known = new Map()

/** Réponse déjà reçue pour ce texte, ou undefined. */
export const recall = (q) => known.get(plain(q))

/** Renvoie une liste de lieux, ou null si aucun service ne répond ou si `signal` a annulé la demande. */
export async function searchPlaces(q, signal) {
  const key = plain(q)
  if (known.has(key)) return known.get(key)
  const resting = performance.now() < restUntil
  for (const service of resting ? [openMeteo, photon] : [photon, openMeteo]) {
    try {
      const found = (await service(q, signal)).filter((p) => p.name)
      // Une réponse de secours ignore les rues : elle ne doit pas masquer celle de Photon plus tard.
      if (service === photon) {
        known.set(key, found)
        if (known.size > KEPT) known.delete(known.keys().next().value)
      }
      return found
    } catch {
      if (signal?.aborted) return null
      if (service === photon) restUntil = performance.now() + 20000
    }
  }
  return null
}
