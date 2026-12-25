// for a row that acts as a button but can't be a <button>, as it's draggable or has buttons in
// it: Enter and Space do what a click does. Not when they're pressed on a button inside the row
export function onActivate(e: KeyboardEvent, action: () => void) {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault(); // Space would scroll
  action();
}

const TYPING =
  "textarea, select, [contenteditable], input:not([type=range], [type=checkbox], [type=radio], [type=button])";
const PRESSABLE = "button, summary, input[type=checkbox], input[type=radio], [role=button], [role=switch]";

// Space does `action` anywhere in the app, except while typing, or on a button reached with
// Tab, which it presses as usual. A clicked button also keeps the focus, but there Space
// shouldn't press it again. Returns a function that stops it
export function onSpace(action: () => void) {
  let usedTab = false; // to get to what has the focus, instead of the mouse

  const onPointerDown = () => (usedTab = false);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab") usedTab = true;
    if (e.key !== " " || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing) return;

    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest(TYPING) || (usedTab && target?.closest(PRESSABLE))) return;

    e.preventDefault(); // no scrolling, and no press of a clicked button
    e.stopPropagation(); // nor of a clicked row, see onActivate
    if (!e.repeat) action(); // once while it's held down
  };

  // capture: before the page's own handlers
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("keydown", onKeyDown, true);
  return () => {
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("keydown", onKeyDown, true);
  };
}
