// Des files d'attente séparées : le relief, dont tout dépend, ne doit jamais attendre l'eau ni les immeubles.

class Pool {
  #workers
  #next = 0
  #id = 0
  #waiting = new Map()

  constructor(size) {
    this.#workers = Array.from({ length: size }, () => {
      const w = new Worker(new URL('./worker/geo.worker.js', import.meta.url), { type: 'module' })
      w.onmessage = ({ data }) => {
        const job = this.#waiting.get(data.id)
        this.#waiting.delete(data.id)
        if (data.error) job?.reject(new Error(data.error))
        else job?.resolve(data.result)
      }
      return w
    })
  }

  run(job, args) {
    const id = ++this.#id
    const worker = this.#workers[this.#next++ % this.#workers.length]
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject })
      worker.postMessage({ id, job, args })
    })
  }
}

const cores = navigator.hardwareConcurrency || 4
export const groundPool = new Pool(cores > 4 ? 2 : 1)
export const waterPool = new Pool(cores > 6 ? 2 : 1)
export const wavePool = new Pool(cores > 6 ? 2 : 1)
export const cityPool = new Pool(cores > 6 ? 3 : 2)

let pieces
/** Réservée à la comparaison des tailles : créée seulement quand on s'en sert. */
export const piecePool = () => (pieces ??= new Pool(1))
