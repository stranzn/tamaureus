import { createSignal, createEffect, onMount } from "solid-js";
import SettingSelect from "./setting-select";

// 1. CONFIGURATION
const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "midnight", label: "Midnight" },
] as const;

// 2. TYPES
// This creates a type: "system" | "light" | "dark" | "midnight"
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

export default function ThemeToggle() {
  const [theme, setTheme] = createSignal<ThemeValue>("system");

  const updateDOM = (selectedTheme: ThemeValue) => {
    const html = document.documentElement;
    const effectiveClass = getEffectiveThemeClass(selectedTheme);

    // DYNAMIC CLEANUP: Remove any class that exists in our configuration
    html.classList.remove(...THEME_CLASSES);

    // Add the new class (unless it's 'light', which is default)
    if (effectiveClass !== "light") {
      html.classList.add(effectiveClass);
    }
  };

  onMount(() => {
    const saved = localStorage.getItem("theme") as ThemeValue | null;
    if (saved && THEME_OPTIONS.some(t => t.value === saved)) {
      setTheme(saved);
    }
  });

  createEffect(() => {
    const current = theme();
    localStorage.setItem("theme", current);
    updateDOM(current);
  });

  onMount(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleSystemChange = () => {
      if (theme() === "system") updateDOM("system");
    };
    mediaQuery.addEventListener("change", handleSystemChange);
    return () => mediaQuery.removeEventListener("change", handleSystemChange);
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

/**
 * OPTIMIZED MOUNT FUNCTION
 */
export function mountTheme() {
  const saved = localStorage.getItem("theme") as ThemeValue | null;
  const html = document.documentElement;

  let mode: ThemeValue = "system";
  if (saved && THEME_OPTIONS.some((t) => t.value === saved)) {
    mode = saved;
  }

  const effectiveClass = getEffectiveThemeClass(mode);

  html.classList.remove(...THEME_CLASSES);
  if (effectiveClass !== "light" && THEME_CLASSES.includes(effectiveClass as any)) {
    html.classList.add(effectiveClass);
  }
}
  




