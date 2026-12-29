import { createEffect, createSignal, on, Show, type Component } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { loadSongs } from "../../store/libraryStore";
import type { DownloadResult, OnSame } from "../../store/ytdlpStore";
import type { Track } from "../../types/library";
import { formatDuration } from "../../utils/format";
import { imageUrl } from "../../utils/image";
import { createSongDetails, SongFieldsForm } from "./song-details";
import SongWindow, { cancelButton, saveButton } from "./song-window";

interface ModalProps {
  filePath: string;
  title: string;
  artist: string; // as written, ex. "A feat. B"
  artists?: string[]; // the names, if the source lists them separately
  album: string;
  albumArtist?: string | null;
  albumArtists?: string[];
  trackNumber?: number | null;
  discNumber?: number | null;
  releaseYear?: number | null;
  uploadYear?: number | null; // of a download
  fileFormat: string;
  fileSize: number;
  durationMs: number;
  thumbnailBase64: string;
  thumbnailMime: string;
  source?: "local" | "download"; // defaults to "local"
  onConfirmed?: (result: { id: number; duplicate: boolean }) => void;
  onCancelled?: () => void;
  // download only: modal closed via backdrop/Escape, file kept for reviewing later
  onClosed?: () => void;
}

export function musicUpload() {
  const [open, setOpen] = createSignal(false);

  const openModal = () => {
    setOpen(true);
  };

  const closeModal = () => {
    setOpen(false);
  };

  const Modal: Component<ModalProps> = (props) => {
    const [saving, setSaving] = createSignal(false);
    const [saveError, setSaveError] = createSignal<string | null>(null);
    // a song in the library with the same name: is this another version of it?
    const [same, setSame] = createSignal<Track | null>(null);
    const isDownload = () => props.source === "download";
    const cover = () =>
      props.thumbnailBase64 ? imageUrl(props.thumbnailBase64, props.thumbnailMime) : null;

    const details = createSongDetails({ active: open, preselectAlbum: true });

    createEffect(() => {
      if (!open()) return;
      details.load({
        title: props.title ?? "",
        artist: props.artist ?? "",
        artists: props.artists ?? [],
        album: props.album ?? "",
        album_artist: props.albumArtist ?? null,
        album_artists: props.albumArtists ?? [],
        release_year: props.releaseYear ?? null,
        upload_year: props.uploadYear,
      });
      setSaveError(null);
      setSame(null);
    });
    // the question was about another name
    createEffect(on([details.title, details.credit], () => setSame(null), { defer: true }));

    const songFields = () => ({
      ...details.values(),
      track_number: props.trackNumber ?? null,
      disc_number: props.discNumber ?? null,
      upload_year: props.uploadYear ?? null,
    });

    const saveTrack = async (onSame: OnSame = "ask") => {
      if (saving()) return;
      if (!details.values().title.trim()) {
        setSaveError("The song needs a title");
        return;
      }
      if (details.yearProblem()) return; // the field says so
      setSaving(true);
      setSaveError(null);
      if (isDownload()) {
        // saved right after typing: don't use outdated artists or an outdated match
        await details.commitArtistDraft();
        await details.lookUpAlbum();
        try {
          const payload = {
            file_path: props.filePath,
            ...songFields(),
            file_format: props.fileFormat,
            file_size: props.fileSize,
            duration_ms: props.durationMs,
            thumbnail_base64: props.thumbnailBase64 || null,
            thumbnail_mime: props.thumbnailMime || null,
          };

          const result = await invoke<DownloadResult>("confirm_track_import", {
            extracted: payload,
            onSame,
          });
          setSame(result.same);
          if (result.same) return;

          loadSongs();
          props.onConfirmed?.(result);
          closeModal();
        } catch (err) {
          console.error("Confirm import error:", err);
          setSaveError(`Couldn't add the song: ${String(err)}`);
        } finally {
          setSaving(false);
        }
        return;
      }

      // local file
      await details.commitArtistDraft();
      await details.lookUpAlbum();
      const confirmedPath = await moveFile();

      if (!confirmedPath) {
        setSaveError("Couldn't move the file into your music folder");
        setSaving(false);
        return;
      }

      try {
        const payload = {
          file_path: confirmedPath,
          ...songFields(),
          file_format: props.fileFormat,
          file_size: props.fileSize,
          duration_ms: props.durationMs,
          thumbnail_base64: props.thumbnailBase64,
          thumbnail_mime: props.thumbnailMime,
        };

        const id = await invoke("add_track", { track: payload });
        loadSongs();
        props.onConfirmed?.({ id: id as number, duplicate: false });
        closeModal();
      } catch (err) {
        console.error("Save error:", err);
        setSaveError(`Couldn't add the song: ${String(err)}`);
      } finally {
        setSaving(false);
      }
    };

    const handleCancel = async () => {
      if (props.source === "download" && props.filePath) {
        try {
          await invoke("discard_pending_download", {
            filePath: props.filePath,
          });
        } catch (err) {
          console.error("Discard error:", err);
        }
      }
      props.onCancelled?.();
      closeModal();
    };

    const moveFile = async () => {
      try {
        const destination = await get_user_music_dir();
        console.log("Moving file to:", destination);
        console.log("Source file:", props.filePath);
        const confirmedPath = await invoke("move_file_to_dir", {
          srcFile: props.filePath,
          destDir: destination,
        });
        console.log("File moved to:", destination);
        return confirmedPath;
      } catch (err) {
        console.error("Move file error:", err);
      }
    };

    const get_user_music_dir = async (): Promise<string> => {
      try {
        const musicDir = await invoke<string>("load_music_dir");
        return musicDir;
      } catch (err) {
        console.error("Error getting user music directory:", err);
        return "";
      }
    };

    // backdrop click / Escape: for a download, just close and keep the file so the
    // user can review it later; a stray click must not throw a finished download away
    const handleDismiss = () => {
      if (isDownload()) {
        props.onClosed?.();
        closeModal();
      } else {
        handleCancel();
      }
    };

    return (
      <Show when={open()}>
        <SongWindow
          title="Add song"
          cover={cover()}
          fileSize={props.fileSize}
          durationMs={props.durationMs}
          fileFormat={props.fileFormat}
          onDismiss={handleDismiss}
          message={
            <>
              <Show when={saveError()}>
                <p class="mt-6 text-sm text-danger break-words">{saveError()}</p>
              </Show>
              <Show when={same()}>
                {(song) => (
                  <p role="status" class="mt-6 text-sm text-pretty text-warning wrap-anywhere">
                    You already have "{song().title}" by {song().artist_name || "an unknown artist"}.
                    Yours is {formatDuration(song().duration_ms)} long, this one is{" "}
                    {formatDuration(props.durationMs)}.
                  </p>
                )}
              </Show>
            </>
          }
          buttons={
            <Show
              when={!same()}
              fallback={
                <>
                  <button
                    onClick={() => saveTrack("keep_mine")}
                    disabled={saving()}
                    class={cancelButton}
                  >
                    Keep mine
                  </button>
                  <button
                    onClick={() => saveTrack("add_both")}
                    disabled={saving()}
                    class={saveButton}
                  >
                    Add both
                  </button>
                </>
              }
            >
              <button onClick={handleCancel} disabled={saving()} class={cancelButton}>
                {isDownload() ? "Discard" : "Cancel"}
              </button>
              <button onClick={() => saveTrack()} disabled={saving()} class={saveButton}>
                {saving() ? "Adding…" : "Add to library"}
              </button>
            </Show>
          }
        >
          <SongFieldsForm details={details} />
        </SongWindow>
      </Show>
    );
  };

  return { Modal, openModal, closeModal };
}
