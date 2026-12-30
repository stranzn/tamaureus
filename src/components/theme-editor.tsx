import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { X } from "./icons";
import SidePanel from "./side-panel";
import ColorWheel from "./listen/ColorWheel";
import { Amount } from "./listen/VisualizerOptions";
import { iconButton, quietButton, smallButton } from "./download/shared";
import { textField } from "./text-field";
import { ask } from "../store/dialogStore";
import { queueStore } from "../store/queueStore";
import {
  changeTheme,
  closeThemeEditor,
  customTheme,
  deleteTheme,
  isThemeChanged,
  undoThemeChanges,
  type CustomTheme,
} from "../store/themeStore";
import { onWheel, wheelColor } from "../utils/color";
import { betterColor, type ThemeColors } from "../utils/theme-colors";

const PARTS: { key: keyof ThemeColors; label: string; problem: string }[] = [
  { key: "background", label: "Background", problem: "" },
  { key: "text", label: "Text", problem: "Hard to read" },
  { key: "accent", label: "Buttons and links", problem: "Hard to see" },
  { key: "playing", label: "Player", problem: "Hard to see" },
];

// Changes the colours of a theme the user made. It's next to the page and not in a window, as
// the whole app shows them right away. They're kept, so there's nothing to save
export default function ThemeEditor() {
  const [part, setPart] = createSignal<keyof ThemeColors>("background"); // on the wheel

  const onKeyDown = (e: KeyboardEvent) => {
    // a window above it closes first
    if (e.key === "Escape" && !document.querySelector("[role=dialog]")) closeThemeEditor();
  };
  onMount(() => document.addEventListener("keydown", onKeyDown));
  onCleanup(() => document.removeEventListener("keydown", onKeyDown));

  // the panel is in the place of the queue: its button brings the queue back
  createEffect(
    on(
      queueStore.isOpen,
      () => {
        queueStore.setIsOpen(true);
        closeThemeEditor();
      },
      { defer: true },
    ),
  );

  const remove = async (theme: CustomTheme) => {
    const confirmed = await ask({
      title: "Delete theme",
      text: `Delete "${theme.name.trim() || "Unnamed theme"}"? This can't be undone.`,
      confirm: "Delete",
      isDanger: true,
    });
    if (confirmed) deleteTheme(theme.id);
  };

  return (
    <Show when={customTheme()}>
      {(theme) => {
        const change = (key: keyof ThemeColors, color: string) =>
          changeTheme({ colors: { ...theme().colors, [key]: color } });

        return (
          <SidePanel label="Edit theme">
            <div class="flex min-h-0 flex-1 flex-col">
              <div class="min-h-0 flex-1 overflow-y-auto px-6 pt-5 pb-3">
                <div class="flex items-center justify-between">
                  <h2 class="text-base font-semibold text-ink">Edit theme</h2>
                  <button
                    class={iconButton}
                    title="Close"
                    aria-label="Close"
                    onClick={() => closeThemeEditor()}
                  >
                    <X size={16} />
                  </button>
                </div>

                <label class="mt-3 block">
                  <span class="mb-2 block text-xs font-semibold text-ink">Name</span>
                  <input
                    type="text"
                    maxLength={40}
                    value={theme().name}
                    onInput={(e) => changeTheme({ name: e.currentTarget.value })}
                    class={`${textField} h-9 w-full px-3 text-sm`}
                  />
                </label>

                <p class="mt-5 mb-2 text-xs font-semibold text-ink">Colours</p>
                {/* their fill sticks out, so the samples line up with the text above */}
                <div class="-mx-2 flex flex-col">
                  <For each={PARTS}>
                    {({ key, label, problem }) => (
                      <ColorRow
                        label={label}
                        color={theme().colors[key]}
                        isChosen={part() === key}
                        onChoose={() => setPart(key)}
                        problem={problem}
                        better={betterColor(theme().colors, key)}
                        onUse={(color) => change(key, color)}
                      />
                    )}
                  </For>
                </div>

                {/* keyed: each colour has its own place on the wheel */}
                <Show when={part()} keyed>
                  {(key) => (
                    <Picker
                      label={PARTS.find((p) => p.key === key)!.label}
                      color={theme().colors[key]}
                      onChange={(color) => change(key, color)}
                    />
                  )}
                </Show>
              </div>

              {/* Always in view, also in a low window. Everything above it fits in 1024x768, the size
                  the app starts with */}
              <div class="flex shrink-0 items-center border-t border-line px-6 py-4">
                <button class={`${quietButton} -ml-3`} onClick={() => remove(theme())}>
                  Delete
                </button>
                {/* keeps its place, so nothing moves with the first change */}
                <button
                  class={`${quietButton} ml-auto`}
                  classList={{ invisible: !isThemeChanged() }}
                  onClick={undoThemeChanges}
                >
                  Undo changes
                </button>
                <button
                  class={`${smallButton} ml-1`}
                  onClick={() => closeThemeEditor({ keepsTheme: true })}
                >
                  Done
                </button>
              </div>
            </div>
          </SidePanel>
        );
      }}
    </Show>
  );
}

// The chosen one looks like the song that's playing in a list. A problem fits in the row, so the
// wheel below stays where it is while a colour is dragged
function ColorRow(props: {
  label: string;
  color: string;
  isChosen: boolean;
  onChoose: () => void;
  problem: string;
  better: string | null; // a similar one without the problem
  onUse: (color: string) => void;
}) {
  return (
    <div
      class="flex h-10 items-center gap-2 rounded-lg pr-2 transition-colors"
      classList={{ "bg-raised": props.isChosen, "hover:bg-raised": !props.isChosen }}
    >
      <button
        class="flex h-full min-w-0 flex-1 items-center gap-3 rounded-lg pl-2 text-left"
        aria-pressed={props.isChosen}
        onClick={props.onChoose}
      >
        <Sample color={props.color} class="size-7 rounded-md" />
        <span class="min-w-0">
          <span class="block truncate text-sm font-medium text-ink">{props.label}</span>
          <Show when={props.better}>
            <span class="block truncate text-xs text-warning">{props.problem}</span>
          </Show>
        </span>
      </button>
      <Show when={props.better}>
        {(better) => (
          <button
            class={`${smallButton} flex items-center gap-2`}
            title={better()}
            aria-label={`Use ${better()} for ${props.label}`}
            onClick={() => props.onUse(better())}
          >
            <Sample color={better()} class="size-4 rounded-sm" />
            Use this
          </button>
        )}
      </Show>
    </div>
  );
}

// the line around it is for a colour that's the same as what's behind it
const Sample = (props: { color: string; class: string }) => (
  <span
    class={`shrink-0 border border-line-strong ${props.class}`}
    style={{ background: props.color }}
  />
);

function Picker(props: { label: string; color: string; onChange: (color: string) => void }) {
  // The place on the wheel is kept apart from the colour: black and grey have none of their own,
  // so it would jump to the top while the brightness is dragged through them
  const [place, setPlace] = createSignal(onWheel(props.color));
  const [typed, setTyped] = createSignal<string | null>(null); // not a whole colour yet

  let own = props.color;
  createEffect(() => {
    if (props.color !== own) setPlace(onWheel(props.color)); // changed by something else
    own = props.color;
  });

  const move = (patch: Partial<ReturnType<typeof place>>) => {
    const next = { ...place(), ...patch };
    setPlace(next);
    setTyped(null);
    own = wheelColor(next.hue, next.saturation, next.shade);
    props.onChange(own);
  };

  const type = (text: string) => {
    setTyped(text);
    const digits = text.trim().replace(/^#/, "").toLowerCase();
    const whole = /^[0-9a-f]{3}$/.test(digits) ? digits.replace(/./g, "$&$&") : digits;
    if (/^[0-9a-f]{6}$/.test(whole)) props.onChange(`#${whole}`);
  };

  return (
    <div class="mt-4 flex flex-col gap-2">
      {/* The wheel is always at its brightest, as on a dark one there's nothing to choose from.
          The marker has the real colour */}
      <ColorWheel
        hue={place().hue}
        saturation={place().saturation}
        shade={0}
        color={props.color}
        // black has no colour, so it needs a bit of light to show the one that's picked
        onChange={(at) => move({ ...at, shade: Math.min(place().shade, 90) })}
      />
      <Amount
        label="Brightness"
        value={100 - place().shade}
        onChange={(brightness) => move({ shade: 100 - brightness })}
      />
      <label class="flex items-center gap-3">
        <span class="w-20 shrink-0 text-xs text-ink">Code</span>
        <input
          type="text"
          aria-label={`${props.label}, colour code`}
          spellcheck={false}
          maxLength={9}
          value={typed() ?? props.color}
          onInput={(e) => type(e.currentTarget.value)}
          onBlur={() => setTyped(null)}
          class={`${textField} h-8 min-w-0 flex-1 px-3 text-xs tabular-nums`}
        />
      </label>
    </div>
  );
}
