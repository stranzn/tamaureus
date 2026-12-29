import { createEffect, on, onCleanup, onMount, Show } from "solid-js";
import { X } from "../icons";
import { createSongDetails, SongFieldsForm } from "../modals/song-details";
import { explainError, iconButton, quietButton, smallButton } from "./shared";
import SidePanel from "../side-panel";
import SongCover from "./SongCover";
import { queueStore } from "../../store/queueStore";
import { ytdlpStore, type DownloadJob } from "../../store/ytdlpStore";
import { formatDuration } from "../../utils/format";
import { imageUrl } from "../../utils/image";

// Changes the details of a downloaded song of a playlist before it's added to the library.
// They're kept while typing, so there's nothing to save
export default function EditPanel(props: { job: DownloadJob }) {
  const job = () => props.job;
  const songs = () => ytdlpStore.jobsOf(job().batchId!);
  const place = () => songs().findIndex((j) => j.id === job().id);
  const close = () => ytdlpStore.setEditing(null);

  // the next one that can be edited, and after the last one the first
  const next = () => {
    const all = songs();
    return [...all.slice(place() + 1), ...all.slice(0, place())].find((j) => j.status === "ready");
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // a window above it closes first
    if (e.key === "Escape" && !document.querySelector("[role=dialog]")) close();
  };
  onMount(() => document.addEventListener("keydown", onKeyDown));
  onCleanup(() => document.removeEventListener("keydown", onKeyDown));

  // the panel is in the place of the queue: its button brings the queue back
  createEffect(
    on(
      queueStore.isOpen,
      () => {
        queueStore.setIsOpen(true);
        close();
      },
      { defer: true },
    ),
  );

  return (
    <SidePanel label="Edit song">
      <div class="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div class="flex items-center justify-between">
          <h2 class="text-base font-semibold text-ink">Edit song</h2>
          <button class={iconButton} title="Close" aria-label="Close" onClick={close}>
            <X size={16} />
          </button>
        </div>

        <div class="mt-4 mb-5 flex items-center gap-4">
          <SongCover
            src={
              job().track?.thumbnail_base64
                ? imageUrl(job().track!.thumbnail_base64!, job().track!.thumbnail_mime)
                : job().thumbnail
            }
            class="size-24 rounded-lg"
            iconSize={24}
          />
          <div class="text-xs text-ink-muted tabular-nums">
            <p>
              Song {place() + 1} of {songs().length}
            </p>
            <p>{formatDuration(job().track?.duration_ms ?? 0)}</p>
          </div>
        </div>

        <Show when={job().id} keyed>
          {(id) => <Fields id={id} job={job()} />}
        </Show>

        <Show when={job().issue === "failed"}>
          <p class="mt-4 text-xs text-danger wrap-anywhere">
            {explainError(job().error ?? "")}
          </p>
        </Show>

        <div class="mt-5 flex items-center justify-between gap-2 border-t border-line pt-4">
          <button
            class={`${quietButton} -ml-3`}
            onClick={() => {
              const following = next();
              const id = job().id;
              if (following) ytdlpStore.setEditing(following.id);
              ytdlpStore.discardSong(id);
            }}
          >
            Discard song
          </button>
          <button
            class={smallButton}
            disabled={!next()}
            onClick={() => ytdlpStore.setEditing(next()!.id)}
          >
            Next song
          </button>
        </div>
      </div>
    </SidePanel>
  );
}

// made anew for every song, so what's typed always goes to the right one
function Fields(props: { id: string; job: DownloadJob }) {
  const id = props.id;
  const details = createSongDetails({
    active: () => true,
    onEdit: (changed) => ytdlpStore.editSong(id, changed),
    forAll: {
      label: () => {
        const { batchId } = props.job;
        const count = ytdlpStore.sameAlbumSongs(props.job).length;
        const isDownloading = ytdlpStore
          .jobsOf(batchId!)
          .some((j) => j.status === "queued" || j.status === "downloading");
        // how many of the ones that are still downloading have this album isn't known yet
        if (isDownloading) return "Do this for all songs with this album";
        return count > 1 ? `Do this for all ${count} songs with this album` : null;
      },
      always: ytdlpStore.isAlbum(props.job),
      initial: props.job.edits?.album_id === undefined,
      onChoose: (albumId, albums, forAll) =>
        ytdlpStore.answerAlbum(id, albumId, albums, forAll),
    },
  });
  const load = () =>
    details.load({ ...ytdlpStore.songOf(props.job), upload_year: props.job.track?.upload_year });
  load();

  // ready to type, in the field that has the problem
  let form!: HTMLDivElement;
  onMount(() => {
    const label = props.job.issue === "album" ? "Album" : "Title";
    const field = form.querySelector<HTMLTextAreaElement>(`textarea[aria-label=${label}]`);
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(field.value.length, field.value.length);
  });

  // an artist that was typed but not entered. Before the song itself can be added
  onCleanup(() => ytdlpStore.serial(details.commitArtistDraft));

  const undo = () => {
    ytdlpStore.undoEdits(id);
    load();
  };

  return (
    <div ref={form}>
      <SongFieldsForm details={details} />
      <Show when={ytdlpStore.isEdited(props.job)}>
        <div class="mt-4 flex items-center justify-between gap-2">
          <p class="text-xs text-ink-muted">Your changes are kept</p>
          <button class={`${quietButton} -mr-3`} onClick={undo}>
            Undo changes
          </button>
        </div>
      </Show>
    </div>
  );
}
