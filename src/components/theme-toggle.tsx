import { createSignal, createEffect } from "solid-js";
import { emit, listen } from "@tauri-apps/api/event";
import SettingSelect from "./setting-select";

// 1. CONFIGURATION
const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "midnight", label: "Midnight" },
  { value: "black", label: "Black" },
] as const;

// 2. TYPES
// This creates a type: "system" | "light" | "dark" | ...
type ThemeValue = typeof THEME_OPTIONS[number]["value"];

// Helper to extract just the theme values (excluding system) for cleanup
const THEME_CLASSES = THEME_OPTIONS
  .map((t) => t.value)
  .filter((v): v is Exclude<ThemeValue, "system"> => v !== "system");

/**
 * Shared helper to resolve 'system' into 'light' or 'dark'
 */
const getEffectiveThemeClass = (selectedTheme: ThemeValue): string => {
  if (selectedTheme === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return selectedTheme;
};

const savedTheme = (): ThemeValue => {
  const saved = localStorage.getItem("theme");
  return THEME_OPTIONS.find((t) => t.value === saved)?.value ?? "system";
};

function applyTheme(theme = savedTheme()) {
  const html = document.documentElement;
  const effectiveClass = getEffectiveThemeClass(theme);

  // DYNAMIC CLEANUP: Remove any class that exists in our configuration
  html.classList.remove(...THEME_CLASSES);

  // Add the new class (unless it's 'light', which is default)
  if (effectiveClass !== "light") {
    html.classList.add(effectiveClass);
  }
}

export default function ThemeToggle() {
  const [theme, setTheme] = createSignal<ThemeValue>(savedTheme());

  createEffect(() => {
    localStorage.setItem("theme", theme());
    applyTheme();
    void emit("theme_changed", theme());
  });

  return (
    <SettingSelect
      label="Theme"
      description="System follows the light or dark setting of your computer"
      value={theme()}
      options={THEME_OPTIONS}
      onChange={(value) => setTheme(value as ThemeValue)}
    />
  );
}

// call once in every window, when it opens. "System" also follows a change while the app is
// open, and the popout player what's picked in the settings
export function mountTheme() {
  applyTheme();
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme());
  void listen<ThemeValue>("theme_changed", ({ payload }) => applyTheme(payload));
}
