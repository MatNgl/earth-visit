import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { matches, merge, plain, recall, searchPlaces } from '../src/search.js'

const reply = (...names) => ({
  ok: true,
  json: async () => ({ features: names.map((name) => ({ properties: { name, city: 'Paris', country: 'France', type: 'street' }, geometry: { coordinates: [2.3, 48.8] } })) }),
})

test('la comparaison ignore accents, majuscules, traits d’union et apostrophes', () => {
  assert.equal(plain('Saint-Malo'), plain('saint malo'))
  assert.equal(plain("L'Île d’Yeu"), 'l ile d yeu')
  assert.ok(matches({ name: 'Rue Lepic', country: 'Paris, France' }, 'lepic par'))
  assert.ok(!matches({ name: 'Rue Lepic', country: 'Paris, France' }, 'lepic lyon'))
})

test('la fusion garde l’ordre et retire les doublons', () => {
  const a = { name: 'Paris', lat: 48.85, lon: 2.35 }
  const b = { name: 'paris', lat: 48.86, lon: 2.34 }
  const c = { name: 'Paris', lat: 33.66, lon: -95.55 }
  assert.deepEqual(merge([[a], [b, c]]), [a, c])
})

test('une réponse connue ne repart pas sur le réseau', async () => {
  const net = mock.method(globalThis, 'fetch', async () => reply('Rue Lepic'))
  const first = await searchPlaces('rue lepic')
  assert.equal(await searchPlaces('Rue  Lepic'), first)
  assert.equal(recall('rue lepic'), first)
  assert.equal(net.mock.callCount(), 1)
  net.mock.restore()
})

test('une recherche annulée n’appelle pas le service de secours et n’est pas retenue', async () => {
  const net = mock.method(globalThis, 'fetch', (_, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))))
  const stop = new AbortController()
  const pending = searchPlaces('rue mouff', stop.signal)
  stop.abort()
  assert.equal(await pending, null)
  assert.equal(net.mock.callCount(), 1)
  assert.equal(recall('rue mouff'), undefined)
  net.mock.restore()
})

test('si Photon refuse, la réponse de secours arrive mais n’est pas mémorisée', async () => {
  const net = mock.method(globalThis, 'fetch', async (url) => url.includes('photon')
    ? { ok: false, status: 429 }
    : { ok: true, json: async () => ({ results: [{ name: 'Nantes', longitude: -1.55, latitude: 47.2, country: 'France' }] }) })
  assert.equal((await searchPlaces('nantes'))[0].name, 'Nantes')
  assert.equal(recall('nantes'), undefined)
  // Photon vient de refuser : la demande suivante va d'abord au secours.
  await searchPlaces('nante')
  assert.match(net.mock.calls.at(-1).arguments[0], /open-meteo/)
  assert.equal(net.mock.callCount(), 3)
  net.mock.restore()
})
