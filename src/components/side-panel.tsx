import { createSignal, type JSX } from "solid-js";

const DEFAULT_WIDTH = 360;
const MIN_WIDTH = 260;
const MAX_WIDTH = 640;
const REST_WIDTH = 500; // always left for the menu and the page

const maxWidth = () => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - REST_WIDTH));
const clampWidth = (width: number) => Math.round(Math.min(maxWidth(), Math.max(MIN_WIDTH, width)));

const loadWidth = () => {
  const saved = parseFloat(localStorage.getItem("queueWidth") ?? "");
  return saved >= MIN_WIDTH && saved <= MAX_WIDTH ? saved : DEFAULT_WIDTH;
};

// What the user chose. It's shown narrower while the window has no room for it. One width for
// all panels, so the page stays as it is when one takes the place of another
const [width, setWidth] = createSignal(loadWidth());
const saveWidth = () => localStorage.setItem("queueWidth", String(width()));

// the place on the right of the page, for the queue or for editing a song
export default function SidePanel(props: { label: string; children: JSX.Element }) {
  const [isResizing, setIsResizing] = createSignal(false);
  let panel!: HTMLElement;

  const startResize = (e: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (e.button !== 0) return;
    e.preventDefault(); // no text selection
    const handle = e.currentTarget;
    const startX = e.clientX;
    const startWidth = panel.offsetWidth;
    handle.setPointerCapture(e.pointerId); // keeps following the mouse outside the handle
    setIsResizing(true);

    const move = (e: PointerEvent) => {
      if (e.clientX !== startX) setWidth(clampWidth(startWidth + startX - e.clientX));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener(
      "lostpointercapture", // released or cancelled
      () => {
        handle.removeEventListener("pointermove", move);
        setIsResizing(false);
        saveWidth();
      },
      { once: true },
    );
  };

  const resizeWithKeys = (e: KeyboardEvent) => {
    const step = { ArrowLeft: 20, ArrowRight: -20 }[e.key];
    if (!step) return;
    e.preventDefault();
    setWidth(clampWidth(panel.offsetWidth + step));
    saveWidth();
  };

  const resetWidth = () => {
    setWidth(DEFAULT_WIDTH);
    saveWidth();
  };

  return (
    <aside
      ref={panel}
      aria-label={props.label}
      class="relative flex flex-col h-full shrink-0 border-l border-line overflow-hidden bg-canvas"
      style={{ width: `min(${width()}px, max(${MIN_WIDTH}px, 100vw - ${REST_WIDTH}px))` }}
    >
      {/* Drag the left edge to resize */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        aria-valuenow={width()}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        tabIndex={0}
        title="Drag to resize, double-click to reset"
        class="absolute inset-y-0 left-0 z-10 w-1.5 border-l-2 cursor-col-resize touch-none transition-colors
          outline-none hover:border-accent focus-visible:border-accent"
        classList={{ "border-accent": isResizing(), "border-transparent": !isResizing() }}
        onPointerDown={startResize}
        onKeyDown={resizeWithKeys}
        onDblClick={resetWidth}
      />
      {props.children}
    </aside>
  );
}
