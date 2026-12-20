// Recherche d'un lieu : Photon (villes, rues, sommets), puis Open-Meteo (villes) si Photon ne répond pas.
const RANGES = { country: 1500000, state: 250000, county: 40000, house: 900, street: 900 }

const label = (...parts) => [...new Set(parts.filter(Boolean))].join(', ')

async function ask(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(2500) })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}

async function photon(q) {
  const { features } = await ask(`https://photon.komoot.io/api/?lang=fr&limit=7&q=${encodeURIComponent(q)}`)
  return features.map(({ properties: p, geometry: { coordinates: [lon, lat] } }) => {
    const name = p.name ?? [p.housenumber, p.street].filter(Boolean).join(' ')
    return {
      name, lon, lat, country: label(...[p.city, p.state, p.country].filter((v) => v !== name)),
      kind: p.osm_value === 'peak' ? 'peak' : 'place', range: RANGES[p.type] ?? 2300,
    }
  })
}

async function openMeteo(q) {
  const { results = [] } = await ask(`https://geocoding-api.open-meteo.com/v1/search?count=7&language=fr&name=${encodeURIComponent(q)}`)
  return results.map((p) => ({
    name: p.name, lon: p.longitude, lat: p.latitude, country: label(p.admin1, p.country), kind: 'place',
    range: p.feature_code === 'PCLI' ? 1500000 : 2300,
  }))
}

let preferred = photon

/** Renvoie une liste de lieux, ou null si aucun service ne répond. */
export async function searchPlaces(q) {
  for (const service of preferred === photon ? [photon, openMeteo] : [openMeteo, photon]) {
    try {
      const found = (await service(q)).filter((p) => p.name)
      preferred = service
      return found
    } catch {
      // On passe au service suivant, et on s'en souviendra pour les prochaines lettres tapées.
    }
  }
  return null
}
