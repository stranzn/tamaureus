import { createResource, For, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { X } from "../icons";
import type { ArtistCredit } from "../../types/library";

interface Props {
  artists: ArtistCredit[];
  draft: string; // typed, but not added yet
  onDraftChange: (text: string) => void;
  onCommit: () => void; // turn the draft into artists
  onRemove: (index: number) => void;
  onSplit: (index: number) => void;
}

// every artist of the song as a tag of its own, so it's visible who it will be linked to
export default function ArtistInput(props: Props) {
  const [library] = createResource(() =>
    invoke<{ id: number; name: string }[]>("get_artists").catch(() => []),
  );

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      props.onCommit();
    } else if (e.key === "Backspace" && !props.draft && props.artists.length > 0) {
      props.onRemove(props.artists.length - 1);
    }
  };

  return (
    <>
      {/* looks like textField, but it's the field in it that gets the focus. has-focus and not
          focus-within, which hovering would win from */}
      <div
        class="flex flex-wrap items-center gap-1.5 w-full rounded-lg bg-field border border-line px-2.5 py-2 text-sm text-ink hover:border-line-strong has-focus:border-accent transition-colors"
      >
        <For each={props.artists}>
          {(artist, index) => (
            <span class="flex items-center gap-1 max-w-full rounded-md bg-raised pl-2 pr-1 py-1">
              <span class="min-w-0 wrap-anywhere">{artist.name}</span>
              <button
                type="button"
                onClick={() => props.onRemove(index())}
                aria-label={`Remove ${artist.name}`}
                class="shrink-0 rounded-md p-0.5 opacity-60 hover:opacity-100 transition-opacity"
              >
                <X size={12} />
              </button>
            </span>
          )}
        </For>
        <input
          type="text"
          list="library-artists"
          aria-label="Add artist"
          value={props.draft}
          onInput={(e) => props.onDraftChange(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          // not when only the window lost the focus, the name may be half typed
          onBlur={(e) => document.activeElement !== e.currentTarget && props.onCommit()}
          placeholder={props.artists.length > 0 ? "Add another" : "Artist"}
          class="flex-1 min-w-28 bg-transparent px-1.5 py-1 focus:outline-none"
        />
        <datalist id="library-artists">
          <For each={library()}>{(artist) => <option value={artist.name} />}</For>
        </datalist>
      </div>

      <For each={props.artists}>
        {(artist, index) => (
          <Show when={artist.parts.length > 1}>
            <p class="pt-1 text-xs text-ink-muted wrap-anywhere">
              Is "{artist.name}" {artist.parts.length} artists?{" "}
              <button
                type="button"
                onClick={() => props.onSplit(index())}
                title={artist.parts.join(" · ")}
                class="font-semibold text-accent underline underline-offset-2 hover:text-accent-hover"
              >
                Split
              </button>
            </p>
          </Show>
        )}
      </For>
    </>
  );
}
