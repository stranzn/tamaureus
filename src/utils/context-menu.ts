import { isMac } from "./platform";

const TEXT_FIELD = "textarea, [contenteditable], input:not([type=range], [type=checkbox], [type=radio], [type=button])";

// The browser's own right-click menu has "Reload" and "Back" in it, which an app doesn't. It
// stays where it helps with text: in fields, and on something selected
export function hideBrowserMenu() {
  window.addEventListener("contextmenu", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const selection = window.getSelection();
    const onSelection =
      !!target && !!selection && !selection.isCollapsed && selection.containsNode(target, true);
    if (!target?.closest(TEXT_FIELD) && !onSelection) e.preventDefault();
  });
}

// Windows also has the browser's keys: reload (which would start running downloads a second
// time), print, find and caret browsing
export function disableBrowserKeys() {
  // reloading helps during development, and on macOS some of them move the cursor in a text
  if (import.meta.env.DEV || isMac) return;
  window.addEventListener("keydown", (e) => {
    const withCtrl = e.ctrlKey && !e.altKey && ["r", "p", "f", "g"].includes(e.key.toLowerCase());
    if (withCtrl || ["F3", "F5", "F7"].includes(e.key)) e.preventDefault();
  });
}

// A file dropped on the window would open in place of the app
export function ignoreDroppedFiles() {
  const ignore = (e: DragEvent) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "none";
  };
  window.addEventListener("dragover", ignore);
  window.addEventListener("drop", ignore);
}
