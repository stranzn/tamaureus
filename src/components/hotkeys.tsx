import { createEffect, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { heldModifiers, HOTKEY_HELP, isModifier, readHotkey, type Hotkey } from "../utils/hotkey";
import { smallButton } from "./download/shared";
import { X } from "./icons";

// same as in hotkeys/mod.rs
const ACTIONS = [
  { id: "toggle", label: "Play or pause" },
  { id: "next", label: "Next song" },
  { id: "previous", label: "Previous song" },
  { id: "volume_up", label: "Volume up" },
  { id: "volume_down", label: "Volume down" },
];

type Status = {
  chosen_by: "app" | "desktop" | "none";
  labels: Record<string, string>;
  problems: Record<string, string>;
  is_set_up: boolean;
  can_change: boolean;
};

const PROBLEMS: Record<string, string> = {
  taken: "Another app already uses these keys, so they don't work here",
  unusable: "These keys can't be used, try others",
};

// Keys that also work while another app is in front, like a game
export default function Hotkeys() {
  const [status, setStatus] = createSignal<Status>();
  const [recording, setRecording] = createSignal<string | null>(null); // for which action
  const [held, setHeld] = createSignal("");
  const [error, setError] = createSignal<{ id: string; text: string } | null>(null);
  const [asking, setAsking] = createSignal(false);

  const load = async () => {
    try {
      setStatus(await invoke<Status>("get_hotkeys"));
    } catch (err) {
      console.error("Failed to load the hotkeys:", err);
    }
  };

  onMount(() => {
    load();
    const unlisten = listen("hotkeys_changed", load);
    onCleanup(() => unlisten.then((stop) => stop()));
  });

  // one after the other, or they could still be paused at the end
  let last: Promise<unknown> = Promise.resolve();
  const send = (command: string, args: Record<string, unknown>) => {
    const sent = last.then(() => invoke(command, args));
    last = sent.catch(() => {});
    return sent;
  };
  const pause = (paused: boolean) =>
    send("pause_hotkeys", { paused }).catch((err) =>
      console.error("Failed to pause the hotkeys:", err),
    );

  const save = async (id: string, hotkey: Hotkey | null) => {
    setError(null);
    try {
      await send("set_hotkey", { action: id, hotkey });
    } catch (err) {
      console.error("Failed to change a hotkey:", err);
      const text =
        err === "taken"
          ? `Another app already uses ${hotkey?.label}, try other keys`
          : (PROBLEMS[String(err)] ?? "Couldn't save this hotkey, try again");
      setError({ id, text });
    }
    await load();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const id = recording();
    if (!id || e.key === "Tab") return; // leaves the button, and with that it stops
    // these keys aren't for the rest of the app now
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === "Escape") return setRecording(null);

    setHeld(heldModifiers(e));
    if (isModifier(e)) return;

    const hotkey = readHotkey(e);
    if (typeof hotkey === "string") return setError({ id, text: hotkey });

    const other = ACTIONS.find((a) => a.id !== id && status()?.labels[a.id] === hotkey.label);
    if (other) {
      return setError({ id, text: `${hotkey.label} is already used for "${other.label}"` });
    }
    void save(id, hotkey);
    setRecording(null);
  };

  const onKeyUp = (e: KeyboardEvent) => {
    e.preventDefault(); // Space would click the button, and Alt open the window's menu
    setHeld(heldModifiers(e));
  };

  createEffect(() => {
    if (!recording()) return;
    setHeld("");
    void pause(true);
    const stop = () => setRecording(null);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", stop);
    onCleanup(() => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", stop);
      setError(null); // about keys that were tried
      void pause(false);
    });
  });

  const record = (id: string, button: HTMLButtonElement) => {
    button.focus(); // a click doesn't do that on macOS
    setError(null);
    setRecording(recording() === id ? null : id);
  };

  const askDesktop = async () => {
    setAsking(true);
    setError(null);
    try {
      await invoke("choose_desktop_hotkeys");
    } catch (err) {
      console.error("Failed to set up the hotkeys:", err);
      setError({ id: "desktop", text: "Your desktop couldn't set them up" });
    } finally {
      setAsking(false);
      load();
    }
  };

  const problem = (id: string) => {
    if (error()?.id === id) return error()!.text;
    const known = status()?.problems[id];
    return known && recording() !== id ? (PROBLEMS[known] ?? PROBLEMS.unusable) : undefined;
  };

  return (
    <Show when={status()}>
      {(status) => (
        <section>
          <h2 class="mt-8 text-base font-semibold text-ink">Hotkeys</h2>
          <Switch>
            <Match when={status().chosen_by === "app"}>
              <p class="mt-1 text-xs text-pretty text-ink-muted">
                These also work while you're in a game or another app. While Tamaureus is open, no
                other app gets the keys you choose
              </p>
              <For each={ACTIONS}>
                {({ id, label }) => (
                  // as high as with a line below the label, so the page doesn't jump
                  <div class="flex min-h-15.5 items-center justify-between gap-4 py-3">
                    <div class="flex min-w-0 flex-col gap-0.5">
                      <span class="text-sm font-medium text-ink">{label}</span>
                      <span
                        role="status"
                        class="text-xs text-pretty empty:hidden"
                        classList={{
                          "text-danger": !!problem(id),
                          "text-ink-muted": !problem(id),
                        }}
                      >
                        {problem(id) ?? (recording() === id ? HOTKEY_HELP : undefined)}
                      </span>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      <Show when={status().labels[id] && recording() !== id}>
                        <button
                          type="button"
                          onClick={() => save(id, null)}
                          aria-label={`Remove the hotkey for ${label}`}
                          title="Remove"
                          class="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-raised transition-colors"
                        >
                          <X size={16} />
                        </button>
                      </Show>
                      <button
                        type="button"
                        data-records-keys={recording() === id ? "" : undefined}
                        onClick={(e) => record(id, e.currentTarget)}
                        onBlur={() => recording() === id && setRecording(null)}
                        aria-label={`Hotkey for ${label}: ${status().labels[id] ?? "none"}`}
                        class="h-8 min-w-36 rounded-lg border bg-field px-3 text-sm transition-colors"
                        classList={{
                          "border-accent text-ink": recording() === id,
                          "border-line-strong hover:border-ink-muted": recording() !== id,
                          "text-ink": recording() !== id && !!status().labels[id],
                          "text-ink-muted": recording() !== id && !status().labels[id],
                        }}
                      >
                        {recording() === id
                          ? held()
                            ? `${held()} + …`
                            : "Press the keys…"
                          : (status().labels[id] ?? "Not set")}
                      </button>
                    </div>
                  </div>
                )}
              </For>
            </Match>

            <Match when={status().chosen_by === "desktop"}>
              <div class="flex items-center justify-between gap-4 py-3">
                <div class="flex min-w-0 flex-col gap-0.5">
                  <span class="text-xs text-pretty text-ink-muted">
                    These also work while you're in a game or another app.{" "}
                    {status().can_change
                      ? "Your desktop asks you which keys to use"
                      : "You can change them in the keyboard settings of your desktop"}
                  </span>
                  <span role="status" class="text-xs text-pretty text-danger empty:hidden">
                    {problem("desktop")}
                  </span>
                </div>
                <Show when={status().can_change}>
                  <button type="button" onClick={askDesktop} disabled={asking()} class={smallButton}>
                    {status().is_set_up ? "Change" : "Set up"}
                  </button>
                </Show>
              </div>
              <Show when={status().is_set_up}>
                <For each={ACTIONS}>
                  {({ id, label }) => (
                    <div class="flex items-center justify-between gap-4 py-2 text-sm">
                      <span class="font-medium text-ink">{label}</span>
                      <span class={status().labels[id] ? "text-ink" : "text-ink-muted"}>
                        {status().labels[id] ?? "Not set"}
                      </span>
                    </div>
                  )}
                </For>
              </Show>
            </Match>

            <Match when={status().chosen_by === "none"}>
              <p class="py-3 text-xs text-pretty text-ink-muted">
                Your desktop doesn't let apps have hotkeys. You can add them in its own keyboard
                settings, with commands like{" "}
                <code class="select-text text-ink">playerctl -p tamaureus play-pause</code>
              </p>
            </Match>
          </Switch>
        </section>
      )}
    </Show>
  );
}
