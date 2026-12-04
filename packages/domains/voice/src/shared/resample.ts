/**
 * Band-limited sample rate conversion for mono speech (windowed sinc).
 *
 * Needed wherever a player does not convert rates itself: react-native-audio-api reads
 * one buffer frame per output frame whatever the buffer's own rate, so 24 kHz speech on
 * a 48 kHz context plays twice as fast and an octave high. Low-pass at the lower rate's
 * Nyquist, so going down filters instead of aliasing. For whole clips: each call starts
 * and ends with silence outside the input, so do not run it per streaming frame.
 */

/** Kernel half-width, in zero crossings of the low-pass sinc. */
const ZEROS = 8
/** Table points per zero crossing (linear interpolation between them). */
const RESOLUTION = 256
/** Cutoff as a fraction of the lower rate's Nyquist: room for the window's transition band. */
const ROLLOFF = 0.95

let table: Float32Array | null = null

/** Blackman-windowed sinc on [0, ZEROS] zero crossings. */
function kernel(): Float32Array {
  if (table) return table
  const n = ZEROS * RESOLUTION
  table = new Float32Array(n + 2)
  table[0] = 1
  for (let k = 1; k <= n; k++) {
    const x = k / RESOLUTION
    const sinc = Math.sin(Math.PI * x) / (Math.PI * x)
    const w = 0.5 + 0.5 * (k / n) // the window's centre (0.5) to its edge (1)
    const blackman = 0.42 - 0.5 * Math.cos(2 * Math.PI * w) + 0.08 * Math.cos(4 * Math.PI * w)
    table[k] = sinc * blackman
  }
  return table
}

/** `pcm` at `from` Hz as the same sound at `to` Hz, always a new array (a copy when they match). */
export function resample(pcm: Float32Array, from: number, to: number): Float32Array<ArrayBuffer> {
  if (from === to) return new Float32Array(pcm)
  const k = kernel()
  const step = from / to
  // Cutoff relative to the input's Nyquist; the kernel spans ZEROS crossings at that cutoff.
  const fc = Math.min(1, to / from) * ROLLOFF
  const reach = ZEROS / fc
  const scale = fc * RESOLUTION
  const out = new Float32Array(Math.round((pcm.length * to) / from))
  const last = pcm.length - 1
  for (let i = 0; i < out.length; i++) {
    const t = i * step
    const lo = Math.max(0, Math.ceil(t - reach))
    const hi = Math.min(last, Math.floor(t + reach))
    let acc = 0
    let sum = 0
    for (let j = lo; j <= hi; j++) {
      const p = Math.abs(t - j) * scale
      const a = p | 0
      const w = k[a] + (k[a + 1] - k[a]) * (p - a)
      acc += pcm[j] * w
      sum += w
    }
    out[i] = sum > 0 ? acc / sum : 0
  }
  return out
}
