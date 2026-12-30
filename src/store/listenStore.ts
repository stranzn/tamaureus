import { createSignal } from "solid-js";

// seconds without mouse or keyboard before focus mode starts, 0 = never
export const FOCUS_DELAYS = [
  { value: 0, label: "Off" },
  { value: 5, label: "5 seconds" },
  { value: 10, label: "10 seconds" },
  { value: 15, label: "15 seconds" },
  { value: 30, label: "30 seconds" },
  { value: 60, label: "1 minute" },
] as const;

export type FocusDelay = (typeof FOCUS_DELAYS)[number]["value"];

// remembers one of `options`, the first one until something is picked
export function savedChoice<T extends string | number>(key: string, options: readonly { value: T }[]) {
  const saved = localStorage.getItem(key);
  const initial = options.find((o) => String(o.value) === saved) ?? options[0];
  const [choice, setChoice] = createSignal<T>(initial.value);
  const choose = (value: T) => {
    setChoice(() => value);
    localStorage.setItem(key, String(value));
  };
  return [choice, choose] as const;
}

export const [focusDelay, setFocusDelay] = savedChoice<FocusDelay>("focus-delay", FOCUS_DELAYS);

// focus mode has a button on the listen page, and doesn't start or end by itself
const [hasFocusButton, setHasFocusButton] = createSignal(
  localStorage.getItem("focus-button") === "true",
);
export { hasFocusButton };
export function toggleFocusButton() {
  localStorage.setItem("focus-button", String(setHasFocusButton((on) => !on)));
}
