import { createSignal } from "solid-js";
import { getCurrentWindow } from "@tauri-apps/api/window";

const [isFullscreen, setIsFullscreen] = createSignal(false);

async function toggleFullscreen() {
  const appWindow = getCurrentWindow();
  try {
    // asks the window, as the system can also change it
    const next = !(await appWindow.isFullscreen());
    await appWindow.setFullscreen(next);
    setIsFullscreen(next);
  } catch (err) {
    console.error("Failed to change fullscreen:", err);
  }
}

// call once, when the app starts
async function mountFullscreen() {
  // on every page, so there's a way out after leaving the one with the button
  window.addEventListener("keydown", (e) => {
    if (e.key !== "F11" || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    if (!e.repeat) void toggleFullscreen();
  });

  const appWindow = getCurrentWindow();
  const update = async () => setIsFullscreen(await appWindow.isFullscreen());
  try {
    await update();
    await appWindow.onResized(update);
  } catch (err) {
    console.error("Failed to read whether the window is fullscreen:", err);
  }
}

export { isFullscreen, toggleFullscreen, mountFullscreen };
