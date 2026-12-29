import { createEffect, createSignal, For, onCleanup, Show, type Component } from "solid-js";
import { Dynamic } from "solid-js/web";
import { Trash } from "./icons";
import { holdFocusMode } from "../store/focusStore";

export interface ContextMenuAction {
  label: string;
  icon?: Component<{ size?: number }>;
  onClick: () => void;
}

interface ContextMenuProps {
  show: boolean;
  x: number;
  y: number;
  title?: string;
  deleteLabel?: string; // defaults to "Delete song"
  actions?: ContextMenuAction[]; // shown above the delete action
  onClose: () => void;
  onDelete?: () => void; // no delete action without it
}

const MARGIN = 8; // to the edges of the window

export default function ContextMenu(props: ContextMenuProps) {
  let menu: HTMLDivElement | undefined;

  // where the mouse is, or as close to it as fits in the window
  const [position, setPosition] = createSignal({ x: 0, y: 0 });
  createEffect(() => {
    if (!props.show || !menu) return;
    const fit = (at: number, size: number, available: number) =>
      Math.max(MARGIN, Math.min(at, available - size - MARGIN));
    const { x, y } = props;
    const start = {
      x: fit(x, menu.offsetWidth, window.innerWidth),
      y: fit(y, menu.offsetHeight, window.innerHeight),
    };
    setPosition(start);

    // It stays next to what was clicked when that's scrolled, until that's out of view. These
    // are the lists it's in, and how far they were scrolled
    const lists = new Map<Element, { left: number; top: number }>();
    let el = document.elementsFromPoint(x, y).find((e) => !menu!.contains(e)) ?? null;
    for (; el; el = el.parentElement) lists.set(el, { left: el.scrollLeft, top: el.scrollTop });

    const onScroll = (e: Event) => {
      const list = e.target as Element;
      const before = lists.get(list);
      if (!before) return; // another one
      const moved = { x: before.left - list.scrollLeft, y: before.top - list.scrollTop };
      const view = list.getBoundingClientRect();
      const isVisible =
        x + moved.x >= view.left &&
        x + moved.x <= view.right &&
        y + moved.y >= view.top &&
        y + moved.y <= view.bottom;
      if (isVisible) setPosition({ x: start.x + moved.x, y: start.y + moved.y });
      else props.onClose();
    };
    document.addEventListener("scroll", onScroll, true);
    onCleanup(() => document.removeEventListener("scroll", onScroll, true));
  });

  // clicking or right-clicking anywhere else closes it, so only one menu is ever open.
  // Capturing, so it closes before that right-click opens the next one. Already when the mouse
  // goes down, as moving the window by its title bar never becomes a click
  createEffect(() => {
    if (!props.show) return;
    holdFocusMode();
    const closeOutside = (e: MouseEvent) => {
      if (!menu?.contains(e.target as Node)) props.onClose();
    };
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("click", closeOutside, true);
    document.addEventListener("contextmenu", closeOutside, true);
    onCleanup(() => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("click", closeOutside, true);
      document.removeEventListener("contextmenu", closeOutside, true);
    });
  });

  createEffect(() => {
    if (!props.show) return;
    const close = () => props.onClose();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation(); // only closes the menu, and not what's behind it
      close();
    };
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", close); // it could be outside of the window then
    onCleanup(() => {
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", close);
    });
  });

  return (
    <Show when={props.show}>
      <div
        ref={menu}
        class="fixed z-50 min-w-[160px] bg-panel border border-line rounded-lg shadow-2xl py-1 flex flex-col"
        style={{
          top: `${position().y}px`,
          left: `${position().x}px`,
          "max-width": "200px"
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Menu Header */}
        <div class="px-4 py-2 text-xs font-semibold text-ink-muted border-b border-line truncate">
          {props.title || "Options"}
        </div>

        <For each={props.actions ?? []}>
          {(action) => (
            <button
              onClick={() => {
                action.onClick();
                props.onClose();
              }}
              class="w-full text-left px-4 py-2.5 text-sm flex items-center gap-3 text-ink hover:bg-raised transition-colors cursor-pointer outline-none"
            >
              <Show when={action.icon}>
                <Dynamic component={action.icon} size={16} />
              </Show>
              <span>{action.label}</span>
            </button>
          )}
        </For>

        {/* Delete Action */}
        <Show when={props.onDelete}>
          <button
            onClick={() => {
              props.onDelete?.();
              props.onClose();
            }}
            class="w-full text-left px-4 py-2.5 text-sm flex items-center gap-3 text-danger hover:bg-danger-soft transition-colors cursor-pointer outline-none"
          >
            <Trash size={16} />
            <span class="font-medium">{props.deleteLabel ?? "Delete song"}</span>
          </button>
        </Show>
      </div>
    </Show>
  );
}
