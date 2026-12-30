import { batch, createSignal } from "solid-js";
import { emit, listen } from "@tauri-apps/api/event";
import { isDarkTheme, themeVariables, type ThemeColors } from "../utils/theme-colors";

// Each one but "system" is a block in layouts/index.css, with its value as the class
export const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "midnight", label: "Midnight" },
  { value: "black", label: "Black" },
] as const;

const THEME_CLASSES = THEME_OPTIONS.map((t) => t.value).filter((v) => v !== "system");

// one the user made
export interface CustomTheme {
  id: string;
  name: string;
  colors: ThemeColors;
  from: string; // the theme that was on before, which comes back when this one is deleted
}

const THEME_CHANGED = "theme_changed";
// the popout player is told everything, as it may not see what was just saved yet
interface ThemeChange {
  theme: string; // a value of THEME_OPTIONS, or the id of a custom one
  custom: CustomTheme | null;
}

const COLOR = /^#[0-9a-f]{6}$/;

function savedThemes(): CustomTheme[] {
  try {
    const saved: CustomTheme[] = JSON.parse(localStorage.getItem("custom-themes") ?? "[]");
    return saved.filter(({ id, name, colors }) =>
      [id, name].every((text) => typeof text === "string") &&
      [colors.background, colors.text, colors.accent, colors.playing].every((c) => COLOR.test(c)),
    );
  } catch (err) {
    console.error("Reading the user's themes failed:", err);
    return [];
  }
}

const [customThemes, setCustomThemes] = createSignal<CustomTheme[]>(savedThemes());
export { customThemes };

const findCustom = (id: string) => customThemes().find((t) => t.id === id) ?? null;
const exists = (value: string) =>
  THEME_OPTIONS.some((t) => t.value === value) || findCustom(value) !== null;

const saved = localStorage.getItem("theme") ?? "system";
const [theme, setThemeSignal] = createSignal(exists(saved) ? saved : "system");
export { theme };
export const customTheme = () => findCustom(theme()); // null = one of the app's own is on

// ---- showing it ----

let shown: string[] = []; // the variables of a custom theme that are set on the page

function show({ theme, custom }: ThemeChange): void {
  const html = document.documentElement;
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const system = prefersDark ? "dark" : "light";
  const variables = custom ? themeVariables(custom.colors) : {};

  shown.filter((name) => !(name in variables)).forEach((name) => html.style.removeProperty(name));
  shown = Object.keys(variables);
  for (const [name, value] of Object.entries(variables)) html.style.setProperty(name, value);

  // a custom theme has the rest from Light or Dark, ex. its shadows. Light has no class
  const base = custom ? (isDarkTheme(custom.colors) ? "dark" : "light") : theme;
  const next = base === "system" ? system : base;
  for (const name of THEME_CLASSES) html.classList.toggle(name, name === next && name !== "light");
}

const current = (): ThemeChange => ({ theme: theme(), custom: customTheme() });

let saveTimer: number | undefined;
function save(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  localStorage.setItem("theme", theme());
  localStorage.setItem("custom-themes", JSON.stringify(customThemes()));
  void emit(THEME_CHANGED, current());
}

// The page follows right away. The rest waits a moment, as this is called all the time while a
// colour is dragged
function changed(): void {
  show(current());
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(save, 150);
}

// Call once in every window, when it opens. "System" also follows a change while the app is
// open, and the popout player what's picked in the settings
export function mountTheme({ isPopout = false } = {}): void {
  let now = current();
  show(now);
  window
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", () => show(isPopout ? now : current()));
  if (isPopout) {
    void listen<ThemeChange>(THEME_CHANGED, ({ payload }) => {
      now = payload;
      show(now);
    });
  } else {
    // closed right after a change
    window.addEventListener("pagehide", () => saveTimer !== undefined && save());
  }
}

// ---- choosing and editing ----

// the theme that's open in the editor, and how it was before
const [editing, setEditing] = createSignal<CustomTheme | null>(null);
let isNew = false; // it was just made
export const isEditingTheme = () => editing() !== null;

export function isThemeChanged(): boolean {
  const before = editing();
  const now = before && findCustom(before.id);
  if (!now) return false;
  const parts = Object.keys(now.colors) as (keyof ThemeColors)[];
  return before.name !== now.name || parts.some((part) => before.colors[part] !== now.colors[part]);
}

export function undoThemeChanges(): void {
  const before = editing();
  if (before) changeTheme({ name: before.name, colors: before.colors });
}

// made, but nothing was done with it
const isUnused = () => isNew && !isThemeChanged();

export function setTheme(value: string): void {
  batch(() => {
    const left = editing();
    if (left && left.id !== value) {
      if (isUnused()) setCustomThemes((all) => all.filter((t) => t.id !== left.id));
      setEditing(null);
    }
    setThemeSignal(value);
  });
  changed();
}

export function openThemeEditor(): void {
  isNew = false;
  setEditing(customTheme());
}

// keepsTheme: "Done" was pressed, so a new one stays even if it's still just a copy
export function closeThemeEditor({ keepsTheme = false } = {}): void {
  const left = editing();
  if (left && !keepsTheme && isUnused()) setTheme(themeBefore(left));
  else setEditing(null);
}

const themeBefore = ({ from }: CustomTheme) => (exists(from) ? from : "system");

export function changeTheme(patch: Partial<Pick<CustomTheme, "name" | "colors">>): void {
  setCustomThemes((all) => all.map((t) => (t.id === theme() ? { ...t, ...patch } : t)));
  changed();
}

// "My theme", or with a number when there's one already
function freeName(name: string): string {
  const taken = [...THEME_OPTIONS.map((t) => t.label), ...customThemes().map((t) => t.name)];
  const isFree = (n: string) => !taken.some((t) => t.trim().toLowerCase() === n.toLowerCase());
  if (isFree(name)) return name;
  for (let n = 2; ; n++) if (isFree(`${name} ${n}`)) return `${name} ${n}`;
}

// starts as a copy of the one that's on, and opens in the editor
export function createTheme(): void {
  const style = getComputedStyle(document.documentElement);
  const canvas = document.createElement("canvas").getContext("2d")!;
  // as #rrggbb, however it's written in the css
  const color = (name: string) => {
    canvas.fillStyle = style.getPropertyValue(name).trim();
    return String(canvas.fillStyle);
  };
  const made: CustomTheme = {
    id: crypto.randomUUID(),
    name: freeName("My theme"),
    colors: {
      background: color("--color-canvas"),
      text: color("--color-ink"),
      accent: color("--background-color-accent"),
      playing: color("--background-color-playing"),
    },
    from: theme(),
  };
  setCustomThemes((all) => [...all, made]);
  setTheme(made.id);
  openThemeEditor();
  isNew = true;
}

export function deleteTheme(id: string): void {
  const removed = findCustom(id);
  if (!removed) return;
  setCustomThemes((all) => all.filter((t) => t.id !== id));
  if (theme() === id) setTheme(themeBefore(removed));
  else changed();
}
