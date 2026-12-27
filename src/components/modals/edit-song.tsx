import { createSignal, onMount, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { createSongDetails, SongFieldsForm } from "./song-details";
import SongWindow, { cancelButton, saveButton } from "./song-window";
import { loadSongs } from "../../store/libraryStore";
import { playerStore } from "../../store/playerStore";
import { queueStore } from "../../store/queueStore";
import { editing, setEditing, type EditedTrack, type Editing } from "../../store/songEditStore";
import { imageUrl } from "../../utils/image";

// once for the whole app, see editSong
export default function EditSongWindow() {
  return (
    <Show when={editing()} keyed>
      {(editing) => <EditWindow {...editing} />}
    </Show>
  );
}

function EditWindow(props: Editing) {
  const { id, song } = props;
  const [isChanged, setIsChanged] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [fileError, setFileError] = createSignal<string | null>(null);

  let artistsChanged = false;
  const details = createSongDetails({
    active: () => true,
    preselectAlbum: true,
    trackId: id,
    currentAlbumId: song.album_id,
    onEdit: (changed) => {
      setIsChanged(true);
      setError(null);
      if (changed.artists) artistsChanged = true;
    },
  });
  details.load({ ...song, album_id: song.album_id ?? undefined });

  let form!: HTMLDivElement;
  onMount(() => {
    const field = form.querySelector<HTMLTextAreaElement>("textarea[aria-label=Title]");
    field?.focus({ preventScroll: true });
    field?.setSelectionRange(field.value.length, field.value.length);
  });

  const close = () => !saving() && setEditing(null);

  const save = async () => {
    if (saving()) return;
    if (!details.title().trim()) {
      setError("The song needs a title");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // saved right after typing: don't use outdated artists or an outdated match
      await details.commitArtistDraft();
      await details.lookUpAlbum();
      const track = details.values();
      if (!artistsChanged) Object.assign(track, { artist: song.artist, artists: song.artists });

      const result = await invoke<EditedTrack>("update_track", { trackId: id, track });
      props.onSaved?.(result);
      await Promise.all([loadSongs(), showInQueue()]);
      if (result.file_error) setFileError(result.file_error);
      else setEditing(null);
    } catch (err) {
      console.error("Failed to save the song:", err);
      setError(`Couldn't save the changes: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SongWindow
      title="Edit metadata"
      cover={song.thumbnail_base64 ? imageUrl(song.thumbnail_base64, song.thumbnail_mime) : null}
      fileSize={song.file_size}
      durationMs={song.duration_ms}
      fileFormat={song.file_format}
      // a click next to the window shouldn't throw away what was changed
      onDismiss={(how) => (how === "escape" || !isChanged() || fileError()) && close()}
      message={
        <>
          <Show when={error()}>
            <p class="mt-6 text-sm text-danger break-words">{error()}</p>
          </Show>
          <Show when={fileError()}>
            <p class="mt-6 text-sm text-warning break-words">
              Saved in Tamaureus, but the file itself still has the old details: {fileError()}
            </p>
          </Show>
        </>
      }
      buttons={
        <Show
          when={!fileError()}
          fallback={
            <button class={saveButton} onClick={close}>
              Close
            </button>
          }
        >
          <button class={cancelButton} disabled={saving()} onClick={close}>
            Cancel
          </button>
          <button class={saveButton} disabled={saving()} onClick={save}>
            {saving() ? "Saving…" : "Save"}
          </button>
        </Show>
      }
    >
      <div ref={form}>
        <SongFieldsForm details={details} />
      </div>
    </SongWindow>
  );
}

// the queue and the player keep the details of their songs
async function showInQueue() {
  await queueStore.syncFromBackend();
  const track = queueStore.currentTrack();
  if (track && track.file_path === playerStore.currentPath()) {
    playerStore.showEdited(
      track.title,
      track.artist_name,
      track.thumbnail_base64 ?? null,
      track.thumbnail_mime ?? null,
    );
  }
}
