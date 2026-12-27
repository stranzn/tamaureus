import { createSignal } from "solid-js";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isMac } from "../utils/platform";

export const ZOOM_LEVELS = [0.9, 1, 1.1, 1.25, 1.5];

// the smallest window the pages are made for, same as minWidth and minHeight in tauri.conf.json
const MIN_WIDTH = 800;
const MIN_HEIGHT = 600;

const loadZoom = () => {
  const saved = parseFloat(localStorage.getItem("zoom") ?? "");
  return ZOOM_LEVELS.includes(saved) ? saved : 1;
};

// what the user chose. It's shown smaller while the window has no room for it
const [zoom, setZoomInternal] = createSignal(loadZoom());

let fits = Infinity; // the largest zoom the window has room for
let shown = 1;

function apply() {
  const next = Math.min(zoom(), fits);
  if (next === shown) return;
  shown = next;
  // the window buttons of macOS don't change with it, so neither does the title bar around
  // them. As far as the search still fits in it
  if (isMac) {
    document.documentElement.style.setProperty("--title-bar", `max(2.25rem, ${3 / next}rem)`);
  }
  getCurrentWebview()
    .setZoom(next)
    .catch((err) => console.error("Failed to change the interface size:", err));
}

function setZoom(level: number) {
  setZoomInternal(level);
  localStorage.setItem("zoom", String(level));
  apply();
}

// from what's on screen, so every press does something visible
function zoomIn() {
  const next = ZOOM_LEVELS.find((level) => level > shown);
  if (next && next <= fits) setZoom(next);
}

function zoomOut() {
  const next = ZOOM_LEVELS.filter((level) => level < shown).pop();
  if (next) setZoom(next);
}

// call once, when the app starts
async function mountZoom() {
  // Ctrl (or Cmd) and + (also without Shift), - or 0
  window.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.key === "+" || e.key === "=") zoomIn();
    else if (e.key === "-" || e.key === "_") zoomOut();
    else if (e.key === "0") setZoom(1);
    else return;
    e.preventDefault();
  });

  const appWindow = getCurrentWindow();
  const update = async () => {
    const scale = await appWindow.scaleFactor();
    const { width, height } = (await appWindow.innerSize()).toLogical(scale);
    if (!width || !height) return; // minimized
    // in steps, so it doesn't change constantly while the window is being resized
    const room = Math.min(width / MIN_WIDTH, height / MIN_HEIGHT);
    fits = Math.max(1, Math.floor(room * 20) / 20);
    apply();
  };

  try {
    await update();
    await appWindow.onResized(update);
    await appWindow.onScaleChanged(update);
  } catch (err) {
    console.error("Failed to read the window size:", err);
    apply();
  }
}

export { zoom, setZoom, mountZoom };
