import { createEffect, createSignal, For, onCleanup, Show, type Component, type JSX } from "solid-js";
import { Dynamic, Portal } from "solid-js/web";
import { Check, CaretRight, DotsThree, FrameCorners, Plus, Waveform } from "../icons";
import AddToPlaylist from "./AddToPlaylist";
import VisualizerOptions from "./VisualizerOptions";
import SettingSwitch from "../setting-switch";
import { holdFocusMode } from "../../store/focusStore";
import { queueStore } from "../../store/queueStore";
import {
  FOCUS_DELAYS,
  focusDelay,
  hasFocusButton,
  setFocusDelay,
  toggleFocusButton,
} from "../../store/listenStore";
import { POSITIONS, visualizer } from "../../store/visualizerStore";

type Submenu = "playlist" | "visualizer" | "focus";

// what the widest submenu (w-72) needs beside the menu
const SUBMENU_ROOM = 300;

const labelOf = <T,>(options: readonly { value: T; label: string }[], value: T) =>
  options.find((o) => o.value === value)?.label;

// The three dots of the listen page. Each row opens a small menu beside it
export default function ListenMenu(props: { buttonClass: string }) {
  let trigger!: HTMLButtonElement;
  let menu: HTMLDivElement | undefined;
  const [isOpen, setIsOpen] = createSignal(false);
  const [submenu, setSubmenu] = createSignal<Submenu | null>(null);
  // the submenus are on the left, unless the open queue leaves no room there
  const [onRight, setOnRight] = createSignal(false);

  // below the dots. Not with a popover of Kobalte: that moves it with a 3D transform, which
  // WebKit draws as a picture of its own and can make the text blurry
  const [position, setPosition] = createSignal({ top: 0, right: 0 });
  const place = () => {
    const dots = trigger.getBoundingClientRect();
    setPosition({ top: dots.bottom + 4, right: window.innerWidth - dots.right });
  };

  const open = () => {
    place();
    setSubmenu(null);
    setIsOpen(true);
    menu?.querySelector<HTMLElement>("button:enabled")?.focus();
  };
  const close = () => setIsOpen(false);

  // the dots close it themselves
  const isOutside = (target: EventTarget) =>
    !menu?.contains(target as Node) && !trigger.contains(target as Node);

  createEffect(() => {
    if (!isOpen()) return;
    holdFocusMode();

    const closeOutside = (e: Event) => isOutside(e.target!) && close();
    // Escape closes one menu at a time
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      const expanded = submenu();
      if (expanded) {
        menu?.querySelector<HTMLElement>(`[data-row=${expanded}]`)?.focus();
        setSubmenu(null);
      } else {
        close();
        trigger.focus();
      }
    };
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", place);
    document.addEventListener("scroll", place, true);
    onCleanup(() => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
    });
  });

  const songId = () => queueStore.currentTrack()?.track_id;

  const toggle = (name: Submenu) => {
    setOnRight(menu!.getBoundingClientRect().left < SUBMENU_ROOM);
    setSubmenu((shown) => (shown === name ? null : name));
  };

  const Row = (row: {
    name: Submenu;
    icon: Component<{ size?: number }>;
    label: string;
    value?: string;
    disabled?: boolean;
    children: JSX.Element;
  }) => {
    const expanded = () => submenu() === row.name && !row.disabled;
    return (
      <div class="relative">
        <button
          data-row={row.name}
          disabled={row.disabled}
          aria-expanded={expanded()}
          onClick={() => toggle(row.name)}
          class="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-ink transition-colors
            enabled:hover:bg-raised focus-visible:-outline-offset-2 disabled:opacity-50"
          classList={{ "bg-raised": expanded() }}
        >
          <Dynamic component={row.icon} size={16} />
          <span class="flex-1">{row.label}</span>
          <span class="text-xs text-ink-muted">{row.value}</span>
          <span class="-mr-1 text-ink-muted">
            <CaretRight size={12} />
          </span>
        </button>
        <Show when={expanded()}>
          <div
            class="absolute -top-1 rounded-lg border border-line bg-panel shadow-2xl"
            classList={{
              "right-full mr-1.5": !onRight(),
              "left-full ml-1.5": onRight(),
            }}
          >
            {row.children}
          </div>
        </Show>
      </div>
    );
  };

  return (
    <>
      <button
        ref={trigger}
        class={props.buttonClass}
        classList={{ "text-ink": isOpen() }}
        title="More"
        aria-label="More"
        aria-haspopup="dialog"
        aria-expanded={isOpen()}
        onClick={() => (isOpen() ? close() : open())}
      >
        <DotsThree size={20} />
      </button>
      <Show when={isOpen()}>
        {/* in a portal, as the page would cut it off */}
        <Portal>
          <div
            ref={menu}
            role="dialog"
            aria-label="Listen page options"
            class="fixed z-50 w-60 rounded-lg border border-line bg-panel py-1 shadow-2xl"
            style={{ top: `${position().top}px`, right: `${position().right}px` }}
            onFocusOut={(e) => {
              if (e.relatedTarget && isOutside(e.relatedTarget)) close(); // left with Tab
            }}
          >
            <Row name="playlist" icon={Plus} label="Add to playlist" disabled={songId() === undefined}>
              <AddToPlaylist trackId={songId()!} />
            </Row>
            <Row
              name="visualizer"
              icon={Waveform}
              label="Visualizer"
              value={labelOf(POSITIONS, visualizer.position)}
            >
              <VisualizerOptions />
            </Row>
            <Row
              name="focus"
              icon={FrameCorners}
              label="Focus mode"
              value={hasFocusButton() ? "Manual" : labelOf(FOCUS_DELAYS, focusDelay())}
            >
              <div class="w-60">
                <div class="px-4">
                  <SettingSwitch
                    label="Manual"
                    description="Start and end it with a button next to fullscreen"
                    checked={hasFocusButton()}
                    onToggle={toggleFocusButton}
                  />
                </div>
                <Show when={!hasFocusButton()}>
                  <Choices
                    title="Start when idle for"
                    options={FOCUS_DELAYS}
                    value={focusDelay()}
                    onChoose={setFocusDelay}
                  />
                </Show>
              </div>
            </Row>
          </div>
        </Portal>
      </Show>
    </>
  );
}

// stays open after a click, to try out a few
function Choices<T extends string | number>(props: {
  title: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChoose: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={props.title} class="pb-1">
      <p class="mb-1 border-y border-line px-4 py-2 text-xs font-semibold text-ink-muted">
        {props.title}
      </p>
      <For each={props.options}>
        {(option) => (
          <button
            role="radio"
            aria-checked={props.value === option.value}
            onClick={() => props.onChoose(option.value)}
            class="flex w-full items-center justify-between px-4 py-2 text-left text-sm text-ink
              transition-colors hover:bg-raised focus-visible:-outline-offset-2"
          >
            {option.label}
            <Show when={props.value === option.value}>
              <Check size={16} class="text-accent" />
            </Show>
          </button>
        )}
      </For>
    </div>
  );
}
