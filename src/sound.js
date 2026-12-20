// Le vent, synthétisé : un bruit filtré dont la force suit la vitesse et l'altitude.
export class Wind {
  on = false
  #ctx
  #gain
  #filter

  async toggle() {
    this.on = !this.on
    if (!this.#ctx) {
      const ctx = new AudioContext()
      const buffer = ctx.createBuffer(1, ctx.sampleRate * 6, ctx.sampleRate)
      const data = buffer.getChannelData(0)
      let last = 0
      for (let i = 0; i < data.length; i++) {
        last = (last + 0.03 * (Math.random() * 2 - 1)) / 1.03
        data[i] = last * 9
      }
      const source = new AudioBufferSourceNode(ctx, { buffer, loop: true })
      this.#filter = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 300, Q: 0.5 })
      this.#gain = new GainNode(ctx, { gain: 0 })
      source.connect(this.#filter).connect(this.#gain).connect(ctx.destination)
      source.start()
      this.#ctx = ctx
    }
    await this.#ctx.resume()
    return this.on
  }

  update(height, speed) {
    if (!this.#ctx) return
    const t = this.#ctx.currentTime
    const rush = Math.min(1, speed / 220)
    const air = Math.max(0, 1 - height / 60000)
    this.#gain.gain.setTargetAtTime(this.on ? air * (0.1 + rush * 0.4) : 0, t, 0.5)
    this.#filter.frequency.setTargetAtTime(240 + rush * 720, t, 0.6)
  }
}
