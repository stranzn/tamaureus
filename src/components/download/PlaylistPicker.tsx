import { createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { Portal } from "solid-js/web";
import { CircleNotch, X } from "../icons";
import SettingSwitch from "../setting-switch";
import SongCover from "./SongCover";
import { explainError, iconButton, primaryButton, quietButton, smallButton } from "./shared";
import { useDialog } from "../../store/dialogStore";
import { playlists } from "../../store/playlistStore";
import { ytdlpStore, type Listing } from "../../store/ytdlpStore";
import { formatDuration } from "../../utils/format";

type Entry = Listing["entries"][number];

const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

// a window with the songs of a playlist, to pick the ones to download
export default function PlaylistPicker(props: { listing: Listing }) {
  useDialog();
  const listing = () => props.listing;
  const entries = () => listing().entries;

  const isOwned = (e: Entry) => e.track_id !== null;
  // a song that's in the library already can still go in the playlist
  const canPick = (e: Entry) => (isOwned(e) ? listing().createPlaylist : e.available);

  const pickable = () => entries().filter(canPick);
  const picked = () => pickable().filter((e) => e.picked);
  const toDownload = () => picked().filter((e) => !isOwned(e)).length;
  const toNumber = () => ytdlpStore.songsToNumber(listing()).length;
  const owned = () => entries().filter(isOwned).length;
  const allPicked = () => picked().length === pickable().length;

  // the songs are added to it if there's one with this name, see find_or_create_playlist
  const existing = () => {
    const name = ytdlpStore.playlistNameOf(listing()).toLowerCase();
    return playlists().find((p) => p.name.toLowerCase() === name);
  };

  let dialog!: HTMLDivElement;
  const close = () => ytdlpStore.closeListing(listing().id);
  // a click next to the window shouldn't throw away what was picked
  const [isChanged, setIsChanged] = createSignal(false);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  onMount(() => {
    dialog.focus(); // Tab goes through the window and not the page behind it
    document.addEventListener("keydown", onKeyDown);
  });
  onCleanup(() => document.removeEventListener("keydown", onKeyDown));

  const CloseButton = () => (
    <button class={iconButton} title="Close" aria-label="Close" onClick={close}>
      <X size={16} />
    </button>
  );

  return (
    <Portal>
      {/* top: below the title bar, so the app can still be moved and closed */}
      <div
        onClick={() => !isChanged() && close()}
        class="fixed inset-0 top-(--title-bar) z-50 flex items-center justify-center p-4 bg-overlay backdrop-blur-md"
      >
        <div
          ref={dialog}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
          onInput={() => setIsChanged(true)}
          role="dialog"
          aria-modal="true"
          aria-label={listing().isAlbum ? "Download album" : "Download playlist"}
          class="flex w-full max-w-230 h-160 max-h-full overflow-hidden rounded-xl outline-none
            bg-canvas text-ink shadow-2xl border border-line
            transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none
            starting:opacity-0 starting:translate-y-2"
        >
          <Switch>
            <Match when={listing().status !== "ready"}>
              <div class="relative flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
                <div class="absolute top-4 right-4">
                  <CloseButton />
                </div>
                <Show
                  when={listing().status === "error"}
                  fallback={
                    <>
                      <CircleNotch size={24} class="animate-spin text-ink-muted" />
                      <p class="text-sm text-ink-muted">Looking up the playlist…</p>
                    </>
                  }
                >
                  <div>
                    <p class="text-base font-semibold text-ink">Couldn't open the playlist</p>
                    <p class="mt-1 text-sm text-ink-muted">{explainError(listing().error ?? "")}</p>
                  </div>
                  <button
                    class={smallButton}
                    onClick={() => ytdlpStore.loadPlaylist(listing().url)}
                  >
                    Try again
                  </button>
                  <details class="max-w-md text-xs text-ink-muted">
                    <summary class="cursor-pointer select-none hover:text-ink transition-colors">
                      Details
                    </summary>
                    <p class="mt-1 whitespace-pre-wrap wrap-anywhere select-text">
                      {listing().error}
                    </p>
                  </details>
                </Show>
              </div>
            </Match>

            <Match when={listing().status === "ready"}>
              <div class="w-74 max-md:w-60 shrink-0 overflow-y-auto border-r border-line bg-panel p-6">
                <SongCover
                  src={listing().thumbnail}
                  class="aspect-square w-full rounded-lg"
                  iconSize={32}
                />
                <h2 class="mt-5 text-xl font-semibold leading-snug text-ink wrap-anywhere">
                  {listing().title}
                </h2>
                <p class="mt-1 text-xs text-ink-muted">
                  {listing().truncated ? "The first " : ""}
                  {songs(entries().length)}
                  <Show when={owned() > 0}>, {owned()} already in your library</Show>
                </p>
                <Show when={toNumber() > 0}>
                  <p class="mt-1 text-xs text-ink-muted text-pretty">
                    {toNumber() === 1 ? "One of those has" : `${toNumber()} of those have`} no track
                    number yet and {toNumber() === 1 ? "gets" : "get"} it from this album
                  </p>
                </Show>

                <div class="mt-5 border-t border-line pt-2">
                  <SettingSwitch
                    label="Add to a playlist"
                    checked={listing().createPlaylist}
                    onToggle={() =>
                      ytdlpStore.updateListing(listing().id, {
                        createPlaylist: !listing().createPlaylist,
                      })
                    }
                  />
                  <Show when={listing().createPlaylist}>
                    <input
                      type="text"
                      aria-label="Name of the playlist"
                      placeholder="Name of the playlist"
                      value={listing().playlistName}
                      onInput={(e) =>
                        ytdlpStore.updateListing(listing().id, {
                          playlistName: e.currentTarget.value,
                        })
                      }
                      class="w-full h-10 rounded-lg bg-field border border-line-strong px-3 text-sm text-ink focus:border-accent focus:outline-none transition-colors"
                    />
                    <p class="mt-2 text-xs text-ink-muted" aria-live="polite">
                      <Show when={existing()} fallback="Makes a new playlist">
                        {(playlist) => (
                          <>
                            You already have this playlist ({songs(playlist().track_count)}). New
                            songs go at the end.
                          </>
                        )}
                      </Show>
                    </p>
                  </Show>
                </div>
              </div>

              <div class="flex min-w-0 flex-1 flex-col">
                <div class="flex h-16 shrink-0 items-center justify-between gap-4 pl-6 pr-4">
                  <p class="flex items-baseline gap-2.5">
                    <span class="text-base font-semibold text-ink">Songs</span>
                    <span class="text-xs text-ink-muted tabular-nums">
                      {picked().length} selected
                    </span>
                  </p>
                  <div class="flex items-center gap-1">
                    <button
                      class={quietButton}
                      onClick={() => {
                        setIsChanged(true);
                        ytdlpStore.pickAll(listing().id, !allPicked());
                      }}
                    >
                      {allPicked() ? "Select none" : "Select all"}
                    </button>
                    <CloseButton />
                  </div>
                </div>

                <ul class="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
                  <For each={entries()}>
                    {(entry, i) => (
                      <li>
                        <label
                          class="flex h-13 items-center gap-3 rounded-lg px-3 transition-colors"
                          classList={{ "cursor-pointer hover:bg-raised": canPick(entry) }}
                        >
                          <input
                            type="checkbox"
                            class="size-4 shrink-0 accent-accent"
                            checked={canPick(entry) && entry.picked}
                            disabled={!canPick(entry)}
                            onChange={(e) =>
                              ytdlpStore.pickEntry(listing().id, i(), e.currentTarget.checked)
                            }
                          />
                          <span
                            class="flex min-w-0 flex-1 items-center gap-3"
                            classList={{ "opacity-60": !canPick(entry) }}
                          >
                            <SongCover src={entry.thumbnail} class="size-9 rounded-md" />
                            <span class="min-w-0">
                              <span
                                class="block truncate text-sm font-medium text-ink"
                                title={entry.title}
                              >
                                {entry.title}
                              </span>
                              <Show when={entry.artist}>
                                <span class="block truncate text-xs text-ink-muted">
                                  {entry.artist}
                                </span>
                              </Show>
                            </span>
                          </span>
                          <span class="shrink-0 text-xs text-ink-muted tabular-nums">
                            {isOwned(entry)
                              ? "In your library"
                              : !entry.available
                                ? "Unavailable"
                                : entry.duration_ms
                                  ? formatDuration(entry.duration_ms)
                                  : ""}
                          </span>
                        </label>
                      </li>
                    )}
                  </For>
                </ul>

                <div class="flex h-18 shrink-0 items-center gap-2 border-t border-line px-6">
                  <p class="mr-auto text-xs text-ink-muted">
                    You can edit the songs before they're added
                  </p>
                  <button
                    onClick={close}
                    class="rounded-lg px-5 h-10 text-sm font-medium text-ink-muted transition-colors hover:bg-raised hover:text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    class={primaryButton}
                    disabled={(picked().length === 0 && toNumber() === 0) || !ytdlpStore.isReady()}
                    onClick={() => ytdlpStore.downloadListing(listing().id)}
                  >
                    {picked().length === 0 && toNumber() > 0
                      ? "Save track numbers"
                      : toDownload() > 0 || picked().length === 0
                      ? `Download ${songs(toDownload())}`
                      : existing()
                        ? "Add to playlist"
                        : "Create playlist"}
                  </button>
                </div>
              </div>
            </Match>
          </Switch>
        </div>
      </div>
    </Portal>
  );
}
