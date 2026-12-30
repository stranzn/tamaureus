// Works out all the colours of a theme from the four the user picks. What each one is for is
// in layouts/index.css, and the numbers here are how far they're apart in the themes there
import { hexToRgb, hexToTone, toneToHex } from "./color";

export interface ThemeColors {
  background: string; // all as #rrggbb
  text: string;
  accent: string; // buttons and links
  playing: string; // the song that's playing
}

// How well one can be read on the other, 1 to 21. 4.5 is enough for small text (WCAG)
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, b] = hexToRgb(hex).map((c) => {
      const part = c / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const READABLE = 4.5;
const COMFORTABLE = 7; // for text that's suggested, so the quieter text has room below it
const SEEN = 1.6; // a button that's any closer to the page gets lost on it

export const isDarkTheme = ({ background }: ThemeColors) =>
  contrast(background, "#ffffff") > contrast(background, "#000000");

const worst = (color: string, surfaces: string[]) =>
  Math.min(...surfaces.map((surface) => contrast(color, surface)));

// The same colour, just light or dark enough to reach this contrast on all of the surfaces.
// When that's not possible, as far as it goes
function shifted(color: string, surfaces: string[], target: number, lighter: boolean): string {
  if (worst(color, surfaces) >= target) return color;
  const tone = hexToTone(color);
  const at = (part: number) =>
    toneToHex({ ...tone, lightness: tone.lightness + ((lighter ? 1 : 0) - tone.lightness) * part });
  let [near, far] = [0, 1];
  for (let i = 0; i < 12; i++) {
    const middle = (near + far) / 2;
    if (worst(at(middle), surfaces) >= target) far = middle;
    else near = middle;
  }
  return far === 1 ? (lighter ? "#ffffff" : "#000000") : at(far);
}

// Another surface next to the page, this much apart from it. Its tint gets a bit stronger, as
// it's harder to see on a lighter one
function surface(page: string, apart: number, lighter: boolean, tint = 1): string {
  const tone = hexToTone(page);
  return shifted(toneToHex({ ...tone, chroma: tone.chroma * tint }), [page], apart, lighter);
}

// what's readable on top of a button: nearly black in its own colour, or white
function onTop(fill: string): string {
  const dark = toneToHex({ ...hexToTone(fill), lightness: 0.18, chroma: 0.03 });
  if (contrast(fill, dark) >= Math.max(READABLE, contrast(fill, "#ffffff"))) return dark;
  return contrast(fill, "#000000") > contrast(fill, "#ffffff") ? "#000000" : "#ffffff";
}

// a bit further from the page, unless its text would be hard to read then
function hovered(fill: string, isDark: boolean): string {
  const tone = hexToTone(fill);
  const moved = (by: number) =>
    toneToHex({ ...tone, lightness: Math.min(1, Math.max(0, tone.lightness + by)) });
  const [first, second] = isDark ? [moved(0.07), moved(-0.06)] : [moved(-0.05), moved(0.06)];
  const isFine = first !== fill && contrast(onTop(fill), first) >= READABLE;
  return isFine ? first : second;
}

function surfaces(background: string, isDark: boolean) {
  // Usually they come closer to the text than the page is. A page that's neither dark nor light
  // has no room for that, so they go the other way
  const hasRoom = (apart: number) =>
    contrast(background, isDark ? "#ffffff" : "#000000") / apart >= READABLE + 0.1;
  if (isDark) {
    const lighter = hasRoom(1.41);
    // darker than the page, unless that's as good as black
    const canBeDarker = contrast(background, "#000000") > 1.06;
    return {
      canvas: background,
      panel: surface(background, 1.11, lighter, 1.2),
      raised: surface(background, 1.25, lighter, 1.4),
      field: canBeDarker
        ? surface(background, 1.06, false, 0.8)
        : surface(background, 1.07, true),
      art: surface(background, 1.41, lighter, 1.7),
      line: surface(background, 1.54, true, 1.7),
      "line-strong": surface(background, 4.2, true, 1.9),
    };
  }
  const lighter = !hasRoom(1.28);
  return {
    canvas: background,
    panel: surface(background, 1.12, true, 0.7),
    raised: surface(background, 1.15, lighter, 1.3),
    field: surface(background, 1.12, true, 0.7),
    art: surface(background, 1.28, lighter, 1.6),
    line: surface(background, 1.34, false, 1.7),
    "line-strong": surface(background, 3.9, false, 1.7),
  };
}

const textSurfaces = (background: string, isDark: boolean) => {
  const { canvas, panel, raised, field, art } = surfaces(background, isDark);
  return [canvas, panel, raised, field, art];
};

const STATUS = {
  dark: { success: "#a3c293", warning: "#e4d07a", danger: "#f08a80" },
  light: { success: "#335c2f", warning: "#8a4200", danger: "#a51b38" },
};

// the variables of index.css. What's missing is the same as in Light or Dark
export function themeVariables(colors: ThemeColors): Record<string, string> {
  const isDark = isDarkTheme(colors);
  const { background, accent, playing } = colors;
  // one that's hard to read is never shown, as then there's no way back to the settings either
  const text = betterColor(colors, "text") ?? colors.text;
  const under = textSurfaces(background, isDark);
  const readable = (color: string) => shifted(color, under, READABLE, isDark);

  // the quieter text is between the text and the page
  const page = hexToTone(background);
  const ink = hexToTone(text);
  const goal = contrast(text, background) ** 0.74;
  let muted = text;
  for (let part = 0.02; part < 0.9; part += 0.02) {
    const lightness = ink.lightness + (page.lightness - ink.lightness) * part;
    const next = toneToHex({ ...ink, lightness });
    if (contrast(next, background) < goal || worst(next, under) < READABLE) break;
    muted = next;
  }

  const status = STATUS[isDark ? "dark" : "light"];
  const [least, most] = isDark ? [0.26, 0.35] : [0.85, 0.95];
  const dangerSoft = toneToHex({
    ...hexToTone(status.danger),
    lightness: Math.min(most, Math.max(least, page.lightness + (isDark ? 0.08 : -0.05))),
    chroma: isDark ? 0.045 : 0.03,
  });
  const danger = shifted(status.danger, [...under, dangerSoft], READABLE, isDark);

  const named = {
    ...surfaces(background, isDark),
    ink: text,
    "ink-muted": muted,
    // as text it may have to be lighter or darker than as a button, see Light in index.css
    accent: readable(accent),
    "accent-hover": hovered(readable(accent), isDark),
    "on-accent": onTop(accent),
    playing: readable(playing),
    "on-playing": onTop(playing),
    success: readable(status.success),
    warning: readable(status.warning),
    danger,
    "danger-soft": dangerSoft,
    "on-status": onTop(danger),
    logo: isDark ? "transparent" : text,
  };
  return {
    ...Object.fromEntries(Object.entries(named).map(([name, value]) => [`--color-${name}`, value])),
    "--background-color-accent": accent,
    "--background-color-accent-hover": hovered(accent, isDark),
    "--background-color-playing": playing,
  };
}

// A better colour when this one is hard to read or to see, otherwise null. Links and the title
// of the playing song take care of themselves, see above
export function betterColor(colors: ThemeColors, part: keyof ThemeColors): string | null {
  if (part === "background") return null; // the text is what has to fit
  const isDark = isDarkTheme(colors);
  const [under, enough, target] =
    part === "text"
      ? [textSurfaces(colors.background, isDark), READABLE, COMFORTABLE]
      : [[colors.background], SEEN, 3];
  return worst(colors[part], under) >= enough
    ? null
    : shifted(colors[part], under, target, isDark);
}
