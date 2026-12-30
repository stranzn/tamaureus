import { createStore } from "solid-js/store";

// How the visualizer of the listen page looks. Every choice works with all of the others

export const POSITIONS = [
  { value: "none", label: "None" },
  { value: "bottom", label: "Bottom" },
  { value: "top", label: "Top" },
  { value: "mirror", label: "Mirror" }, // bottom and top
  { value: "middle", label: "Middle" },
  { value: "circle", label: "Circle" }, // around the cover
] as const;

export const STYLES = [
  { value: "bars", label: "Bars" },
  { value: "blocks", label: "Blocks" },
  { value: "line", label: "Line" },
  { value: "hills", label: "Hills" }, // a line that's filled
  { value: "wave", label: "Wave" }, // the sound itself instead of its frequencies
  { value: "ribbon", label: "Ribbon" }, // fine strands that twist around each other
] as const;

export const COLORS = [
  { value: "theme", label: "Theme" },
  { value: "text", label: "Text" },
  { value: "fade", label: "Fade" }, // from the one to the other
  { value: "cover", label: "Cover" }, // of the song that's playing
  { value: "custom", label: "Custom" }, // picked on a wheel
] as const;

// Hz
export const RANGES = [
  { value: "all", label: "All", from: 40, to: 16000 },
  { value: "bass", label: "Bass", from: 30, to: 300 },
  { value: "mids", label: "Mids", from: 300, to: 4000 },
  { value: "highs", label: "Highs", from: 4000, to: 16000 },
] as const;

export const ORDERS = [
  { value: "rising", label: "Low to high" },
  { value: "centered", label: "Bass in the middle" },
] as const;

type ValueOf<T extends readonly { value: string }[]> = T[number]["value"];

export interface VisualizerSettings {
  position: ValueOf<typeof POSITIONS>;
  style: ValueOf<typeof STYLES>;
  color: ValueOf<typeof COLORS>;
  range: ValueOf<typeof RANGES>;
  order: ValueOf<typeof ORDERS>;
  // 0-100
  height: number;
  detail: number; // how many bars, or bends in a line
  thickness: number;
  smoothness: number;
  strength: number; // brightness: how much it stands out from the background
  // the custom colour, see wheelColor
  hue: number; // 0-360
  saturation: number;
  shade: number;
}

// the detail and thickness are the bars of the seek bar: 3px wide, 2px apart
const DEFAULTS: VisualizerSettings = {
  position: "none",
  style: "bars",
  color: "theme",
  range: "all",
  order: "rising",
  height: 50,
  detail: 75,
  thickness: 53,
  smoothness: 40,
  strength: 75,
  hue: 200,
  saturation: 60,
  shade: 0,
};

const CHOICES = { position: POSITIONS, style: STYLES, color: COLORS, range: RANGES, order: ORDERS };

const isValid = (key: string, value: unknown) =>
  key in CHOICES
    ? CHOICES[key as keyof typeof CHOICES].some((choice) => choice.value === value)
    : typeof value === "number" && value >= 0 && value <= (key === "hue" ? 360 : 100);

const KEY = "visualizer";

// leaves out what this version doesn't know
function load(): VisualizerSettings {
  let saved: Record<string, unknown> = {};
  try {
    saved = Object(JSON.parse(localStorage.getItem(KEY) ?? "{}"));
  } catch {
    // from before there was more than one setting
  }
  const known = Object.keys(DEFAULTS).filter((key) => isValid(key, saved[key]));
  return { ...DEFAULTS, ...Object.fromEntries(known.map((key) => [key, saved[key]])) };
}

const [visualizer, setVisualizerInternal] = createStore(load());
export { visualizer };

export function setVisualizer(changes: Partial<VisualizerSettings>) {
  setVisualizerInternal(changes);
  localStorage.setItem(KEY, JSON.stringify(visualizer));
}

// the look, but not where it is
export const resetVisualizer = () => setVisualizer({ ...DEFAULTS, position: visualizer.position });
