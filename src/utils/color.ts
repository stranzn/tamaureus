// Colours as #rrggbb, as that's what the visualizer can mix

const toHex = (rgb: number[]) =>
  `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0")).join("")}`;

// A colour of the wheel in VisualizerOptions.tsx. hue: degrees, the others 0-100. No saturation
// is white, and the full shade is black
export function wheelColor(hue: number, saturation: number, shade: number): string {
  const channel = (offset: number) => {
    const at = (offset + hue / 60) % 6;
    const colorful = Math.max(0, Math.min(1, at, 4 - at));
    return (1 - (saturation / 100) * colorful) * (1 - shade / 100);
  };
  return toHex([channel(5), channel(3), channel(1)]);
}

export const hexToRgb = (hex: string) =>
  [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];

// where a colour is on the wheel, the other way around
export function onWheel(hex: string): { hue: number; saturation: number; shade: number } {
  const [r, g, b] = hexToRgb(hex);
  const most = Math.max(r, g, b);
  const range = most - Math.min(r, g, b);
  let hue = 0;
  if (range > 0) {
    if (most === r) hue = ((g - b) / range + 6) % 6;
    else if (most === g) hue = (b - r) / range + 2;
    else hue = (r - g) / range + 4;
  }
  return {
    hue: Math.round(hue * 60) % 360,
    saturation: most === 0 ? 0 : Math.round((range / most) * 100),
    shade: Math.round((1 - most / 255) * 100),
  };
}

// ── The colours of a cover ──────────────────────────────────────────────
// In OKLab, where the same lightness looks equally light in every colour. With RGB or HSL a
// yellow and a blue that should be equal are far apart (bottosson.github.io/posts/oklab)

// chroma: how colourful, 0 is grey and 0.3 about the most there is. hue: radians
export interface Tone {
  lightness: number; // 0-1
  chroma: number;
  hue: number;
}

function toLab(r: number, g: number, b: number): [number, number, number] {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const part = c / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function toneToHex({ lightness, chroma, hue }: Tone): string {
  const a = Math.cos(hue) * chroma;
  const b = Math.sin(hue) * chroma;
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  // a screen can't show it this colourful
  if (chroma > 0.005 && linear.some((c) => c < -0.001 || c > 1.001)) {
    return toneToHex({ lightness, chroma: chroma * 0.95, hue });
  }
  return toHex(linear.map((c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));
}

export function hexToTone(hex: string): Tone {
  const [lightness, a, b] = toLab(...hexToRgb(hex));
  return { lightness, chroma: Math.hypot(a, b), hue: Math.atan2(b, a) };
}

const GREY = 0.03; // less colourful than this has no real hue
const HUES = 24; // parts of the colour circle
const APART = 3; // how many of them a second colour is away, at least

// The colour that stands out the most, and another one if there is one. pixels: r, g, b, a...
export function strongestTones(pixels: Uint8ClampedArray): Tone[] {
  // sums of each part of the circle. Colourful pixels count more, as that's what one remembers
  // of a cover, and not its large dark background
  const parts = Array.from({ length: HUES }, () => ({ weight: 0, l: 0, a: 0, b: 0 }));
  let count = 0;
  let lightness = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const [l, a, b] = toLab(pixels[i], pixels[i + 1], pixels[i + 2]);
    count++;
    lightness += l;
    const chroma = Math.hypot(a, b);
    if (chroma < GREY) continue;
    const turn = Math.atan2(b, a) / (2 * Math.PI) + 1;
    const part = parts[Math.floor(turn * HUES) % HUES];
    part.weight += chroma;
    part.l += l * chroma;
    part.a += a * chroma;
    part.b += b * chroma;
  }
  if (count === 0) return [];

  // each with its neighbours, as a colour can be right between two parts
  const groups = parts.map((_, i) => {
    const near = [parts[(i + HUES - 1) % HUES], parts[i], parts[(i + 1) % HUES]];
    const sum = (key: "weight" | "l" | "a" | "b") => near.reduce((all, part) => all + part[key], 0);
    return { at: i, weight: sum("weight"), l: sum("l"), a: sum("a"), b: sum("b") };
  });
  type Group = (typeof groups)[number];
  const strongest = (some: Group[]) => some.reduce((best, g) => (g.weight > best.weight ? g : best));
  const toTone = ({ weight, l, a, b }: Group): Tone => ({
    lightness: l / weight,
    chroma: Math.hypot(a, b) / weight,
    hue: Math.atan2(b, a),
  });

  const first = strongest(groups);
  // black and white, or as good as
  if (first.weight / count < 0.004) return [{ lightness: lightness / count, chroma: 0, hue: 0 }];
  const distance = (g: Group) => {
    const steps = Math.abs(g.at - first.at);
    return Math.min(steps, HUES - steps);
  };
  const second = strongest(groups.filter((g) => distance(g) >= APART));
  return second.weight > first.weight * 0.15 ? [toTone(first), toTone(second)] : [toTone(first)];
}

// Two colours for on top of the blurred cover: the same hues, but light enough for a dark theme
// or dark enough for a light one, or they'd disappear in it
export function readableTones([first, second]: Tone[], isDark: boolean): [string, string] {
  const [least, most] = isDark ? [0.72, 0.86] : [0.42, 0.58];
  const readable = (tone: Tone): Tone => ({
    ...tone,
    lightness: Math.min(most, Math.max(least, tone.lightness)),
    // a pale cover gets a bit more colour, a grey one stays grey
    chroma: Math.max(tone.chroma, Math.min(0.11, tone.chroma * 2.5)),
  });
  const main = readable(first);
  // with only one, the other end is the same a bit stronger
  const other = second
    ? readable(second)
    : { ...main, lightness: main.lightness + (isDark ? 0.09 : -0.09) };
  return [toneToHex(main), toneToHex(other)];
}

const SIZE = 48; // px, enough for its colours

// null: it couldn't be loaded
export async function coverTones(url: string): Promise<Tone[] | null> {
  const image = new Image();
  image.crossOrigin = "anonymous"; // or its pixels can't be read, see covers.rs
  // another address than on the page, where it may be kept from a load without that
  image.src = `${url}?colors`;
  try {
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: SIZE, height: SIZE });
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0, SIZE, SIZE);
    const tones = strongestTones(ctx.getImageData(0, 0, SIZE, SIZE).data);
    return tones.length > 0 ? tones : null;
  } catch (e) {
    console.error("Reading the colours of the cover failed:", e);
    return null;
  }
}
