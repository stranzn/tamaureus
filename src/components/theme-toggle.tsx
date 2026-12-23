import { createSignal, createEffect, onMount, For } from "solid-js";
import { CaretDown } from "./icons";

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
    <label class="flex items-center justify-between gap-4 py-3 cursor-pointer">
      <span class="flex flex-col gap-0.5">
        <span class="text-sm font-medium text-ink">Theme</span>
        <span class="text-xs text-ink-muted">
          System follows the light or dark setting of your computer
        </span>
      </span>

      {/* keeps the arrow on the select */}
      <div class="relative shrink-0">
        <select
          value={theme()}
          onChange={(e) => setTheme(e.currentTarget.value as ThemeValue)}
          class="
            appearance-none cursor-pointer w-36 h-8
            pl-3 pr-9 rounded-lg text-sm
            bg-field 
            text-ink 
            border border-line-strong hover:border-ink-muted
            focus:ring-2 focus:ring-accent focus:outline-none
            transition-colors
          "
        >
          <For each={THEME_OPTIONS}>
            {(item) => <option value={item.value}>{item.label}</option>}
          </For>
        </select>
        
        <div class="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-ink-muted">
          <CaretDown size={16} />
        </div>
      </div>
    </label>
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
  




