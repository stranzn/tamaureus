// for a row that acts as a button but can't be a <button>, as it's draggable or has buttons in
// it: Enter and Space do what a click does. Not when they're pressed on a button inside the row
export function onActivate(e: KeyboardEvent, action: () => void) {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault(); // Space would scroll
  action();
}

// seconds; Shift makes the arrows jump further
const SEEK_KEYS: Record<string, number> = {
  ArrowRight: 10,
  ArrowUp: 10,
  ArrowLeft: -10,
  ArrowDown: -10,
  PageUp: 30,
  PageDown: -30,
};

// where a key pressed on a seek bar goes to in the song, or null when it isn't one for that
export function seekKeyTarget(e: KeyboardEvent, time: number, duration: number): number | null {
  if (e.key === "Home") return 0;
  if (e.key === "End") return duration;
  if (!(e.key in SEEK_KEYS) || e.ctrlKey || e.altKey || e.metaKey) return null;
  const to = time + SEEK_KEYS[e.key] * (e.shiftKey ? 3 : 1);
  return Math.min(duration, Math.max(0, to));
}

const TYPING =
  "textarea, select, [contenteditable], [data-records-keys], input:not([type=range], [type=checkbox], [type=radio], [type=button])";
const PRESSABLE = "button, summary, input[type=checkbox], input[type=radio], [role=button], [role=switch]";

// Space does `action` anywhere in the app, except while typing, or on a button reached with
// Tab, which it presses as usual. A clicked button also keeps the focus, but there Space
// shouldn't press it again. In a question (message-window.tsx) it always presses the button, as
// that has the focus from the start. Returns a function that stops it
export function onSpace(action: () => void) {
  let usedTab = false; // to get to what has the focus, instead of the mouse

  const onPointerDown = () => (usedTab = false);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Tab") usedTab = true;
    if (e.key !== " " || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.isComposing) return;

    const target = e.target instanceof Element ? e.target : null;
    const canPress = usedTab || !!target?.closest("[role=alertdialog]");
    if (target?.closest(TYPING) || (canPress && target?.closest(PRESSABLE))) return;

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
