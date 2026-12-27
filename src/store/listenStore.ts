import { createSignal } from "solid-js";

// What the user picks in the menu of the listen page.
// TODO: nothing uses the visualizer yet, it still has to be made

export const VISUALIZERS = [
  { value: "none", label: "None" },
  { value: "bottom", label: "Bottom" },
  { value: "top", label: "Top" },
  { value: "mirror", label: "Mirror" },
  { value: "circle", label: "Circle" },
] as const;

// seconds without mouse or keyboard before focus mode starts, 0 = never
export const FOCUS_DELAYS = [
  { value: 0, label: "Off" },
  { value: 5, label: "5 seconds" },
  { value: 10, label: "10 seconds" },
  { value: 15, label: "15 seconds" },
  { value: 30, label: "30 seconds" },
  { value: 60, label: "1 minute" },
] as const;

export type Visualizer = (typeof VISUALIZERS)[number]["value"];
export type FocusDelay = (typeof FOCUS_DELAYS)[number]["value"];

// remembers one of `options`, the first one until something is picked
function savedChoice<T extends string | number>(key: string, options: readonly { value: T }[]) {
  const saved = localStorage.getItem(key);
  const initial = options.find((o) => String(o.value) === saved) ?? options[0];
  const [choice, setChoice] = createSignal<T>(initial.value);
  const choose = (value: T) => {
    setChoice(() => value);
    localStorage.setItem(key, String(value));
  };
  return [choice, choose] as const;
}

export const [visualizer, setVisualizer] = savedChoice<Visualizer>("visualizer", VISUALIZERS);
export const [focusDelay, setFocusDelay] = savedChoice<FocusDelay>("focus-delay", FOCUS_DELAYS);
