// Turns the sound that's playing into heights to draw

const SIZE = 4096; // samples, same as WINDOW in tap.rs. A power of 2

// How much each sample counts. Fades in and out, but is the highest at 0.68 and not in the middle:
// then a beat shows up sooner. Later than that, the bass becomes one wide block
const LATEST = Math.log(0.5) / Math.log(0.68);
const weights = Float32Array.from({ length: SIZE }, (_, i) => Math.sin(Math.PI * (i / SIZE) ** LATEST) ** 2);
const TOTAL = weights.reduce((sum, weight) => sum + weight, 0);
const cos = Float32Array.from({ length: SIZE / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE));
const sin = Float32Array.from({ length: SIZE / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / SIZE));
const BITS = Math.log2(SIZE);
const reversed = Uint16Array.from({ length: SIZE }, (_, i) => {
  let r = 0;
  for (let bit = 0; bit < BITS; bit++) if (i & (1 << bit)) r |= 1 << (BITS - 1 - bit);
  return r;
});

const re = new Float32Array(SIZE);
const im = new Float32Array(SIZE);
const loudness = new Float32Array(SIZE / 2);

// How loud each frequency is: loudness[i] is for i * rate / SIZE Hz, 1 is as loud as it gets.
// The result is only valid until the next call
export function spectrum(samples: Float32Array): Float32Array {
  for (let i = 0; i < SIZE; i++) {
    re[reversed[i]] = samples[i] * weights[i];
    im[i] = 0;
  }
  for (let half = 1; half < SIZE; half *= 2) {
    const step = SIZE / (half * 2);
    for (let start = 0; start < SIZE; start += half * 2) {
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const c = cos[k * step];
        const s = sin[k * step];
        const bRe = re[b] * c - im[b] * s;
        const bIm = re[b] * s + im[b] * c;
        re[b] = re[a] - bRe;
        im[b] = im[a] - bIm;
        re[a] += bRe;
        im[a] += bIm;
      }
    }
  }
  for (let i = 0; i < SIZE / 2; i++) loudness[i] = (Math.hypot(re[i], im[i]) * 2) / TOTAL;
  return loudness;
}

// decibels, below and above which a bar is empty and full
const QUIET = -62;
const LOUD = -14;
// music gets quieter by about this much per octave, without it everything's on the left
const TILT = 3.5;

// Heights (0-1, sometimes a bit more) from the lowest to the highest frequency. Each is for
// equally many notes and not Hz, as that's how it sounds
export function bands(spectrum: Float32Array, rate: number, from: number, to: number, count: number) {
  const bin = rate / SIZE;
  const top = Math.min(to, rate / 2 - bin * 2);
  const at = (i: number) => (from * (top / from) ** (i / count)) / bin;
  // between two bins: deep bars are narrower than one, and would come in groups of the same height
  const between = (x: number) => {
    const i = Math.floor(x);
    return spectrum[i] + (spectrum[i + 1] - spectrum[i]) * (x - i);
  };
  return Float32Array.from({ length: count }, (_, i) => {
    const start = at(i);
    const end = at(i + 1);
    let loudest = Math.max(between(start), between((start + end) / 2));
    for (let j = Math.ceil(start); j < end; j++) loudest = Math.max(loudest, spectrum[j]);
    const octaves = Math.log2((((start + end) / 2) * bin) / 1000);
    const db = 20 * Math.log10(loudest + 1e-9) + TILT * octaves;
    // the power keeps the quiet ones low, so the beat stands out
    return Math.max(0, (db - QUIET) / (LOUD - QUIET)) ** 1.9;
  });
}

const WAVE_SAMPLES = 1600;

// The sound itself, -1 to 1. Starts where it goes up through 0, otherwise it jumps around
export function wave(samples: Float32Array, count: number) {
  const latest = SIZE - WAVE_SAMPLES;
  let start = latest;
  for (let i = latest; i > latest - 1200; i--) {
    if (samples[i - 1] < 0 && samples[i] >= 0) {
      start = i;
      break;
    }
  }
  const per = WAVE_SAMPLES / count;
  return Float32Array.from({ length: count }, (_, i) => {
    const from = Math.floor(start + i * per);
    const to = Math.max(from + 1, Math.floor(start + (i + 1) * per));
    let sum = 0;
    for (let j = from; j < to; j++) sum += samples[j];
    return sum / (to - from);
  });
}
