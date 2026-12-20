import { createResource, For, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-solid";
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
      <div
        class="flex flex-wrap items-center gap-1.5 w-full max-h-28 overflow-y-auto rounded-lg bg-black/20 border px-2.5 py-2 text-sm text-content focus-within:bg-black/40 transition-colors duration-300"
        style={{ "border-color": "var(--accent-ui)" }}
      >
        <For each={props.artists}>
          {(artist, index) => (
            <span class="flex items-center gap-1 max-w-full rounded-md bg-black/20 pl-2 pr-1 py-1">
              <span class="truncate" title={artist.name}>
                {artist.name}
              </span>
              <button
                type="button"
                onClick={() => props.onRemove(index())}
                aria-label={`Remove ${artist.name}`}
                class="shrink-0 rounded p-0.5 opacity-60 hover:opacity-100 transition-opacity"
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
          onBlur={() => props.onCommit()}
          placeholder={props.artists.length > 0 ? "Add another..." : "Add artist..."}
          class="flex-1 min-w-28 bg-transparent px-1.5 py-1 placeholder-secondary focus:outline-none"
        />
        <datalist id="library-artists">
          <For each={library()}>{(artist) => <option value={artist.name} />}</For>
        </datalist>
      </div>

      <For each={props.artists}>
        {(artist, index) => (
          <Show when={artist.parts.length > 1}>
            <p class="ml-1 pt-1 text-xs text-secondary break-words">
              Is "{artist.name}" {artist.parts.length} artists?{" "}
              <button
                type="button"
                onClick={() => props.onSplit(index())}
                title={artist.parts.join(" · ")}
                class="font-bold text-content underline underline-offset-2 hover:opacity-70"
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
