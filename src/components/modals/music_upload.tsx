import { Portal } from "solid-js/web";
import {
  Component,
  createSignal,
  Show,
  onCleanup,
  createEffect,
} from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { loadSongs } from "../../store/libraryStore";
import ArtBackdrop from "../art-backdrop";
import { MusicNote } from "../icons";
import { imageUrl } from "../../utils/image";
import { createSongDetails, SongFieldsForm } from "./song-details";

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

  const formatDuration = (duration: number) => {
    // duration in milliseconds
    const minutes = Math.floor(duration / 60000);
    const seconds = Math.floor((duration % 60000) / 1000);
    return `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
  };

  const formatFileSize = (bytes: number) => {
    if (!bytes || bytes <= 0) return "unknown";
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  };

  const Modal: Component<ModalProps> = (props) => {
    const [saving, setSaving] = createSignal(false);
    const [saveError, setSaveError] = createSignal<string | null>(null);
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
      });
      setSaveError(null);
    });

    const songFields = () => ({
      ...details.values(),
      track_number: props.trackNumber ?? null,
      disc_number: props.discNumber ?? null,
    });

    const saveTrack = async () => {
      if (saving()) return;
      if (!details.values().title.trim()) {
        setSaveError("The song needs a title");
        return;
      }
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

          const result = await invoke<{ id: number; duplicate: boolean }>(
            "confirm_track_import",
            { extracted: payload },
          );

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

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open()) handleDismiss();
    };

    document.addEventListener("keydown", onKeyDown);
    onCleanup(() => document.removeEventListener("keydown", onKeyDown));

    return (
      <Portal>
        <Show when={open()}>
          <div
            onClick={handleDismiss}
            class="window-corners fixed inset-0 z-50 flex items-center justify-center bg-overlay backdrop-blur-md transition-opacity"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Add song"
              class="w-full max-w-3xl max-h-[calc(100vh-2rem)] overflow-y-auto rounded-xl
                bg-canvas text-ink shadow-2xl border border-line
                md:grid md:grid-cols-[280px_minmax(0,1fr)]
                transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none
                starting:opacity-0 starting:translate-y-2"
            >
              <div class="flex flex-col gap-6 bg-panel p-6 md:border-r md:border-line relative overflow-hidden">
                <ArtBackdrop src={cover()} class="inset-0" />

                <div class="relative aspect-square w-full overflow-hidden rounded-lg bg-art shadow-cover">
                  <Show
                    when={cover()}
                    fallback={
                      <div class="flex h-full items-center justify-center text-ink-muted">
                        <MusicNote size={32} />
                      </div>
                    }
                  >
                    {(src) => <img src={src()} alt="" class="h-full w-full object-cover" />}
                  </Show>
                </div>

                <div class="relative space-y-2 text-xs font-medium text-ink/80">
                  <div class="flex justify-between border-b border-ink/15 pb-2">
                    <span>Size</span>
                    <span class="text-ink">
                      {formatFileSize(props.fileSize) || "unknown"}
                    </span>
                  </div>
                  <div class="flex justify-between border-b border-ink/15 pb-2">
                    <span>Length</span>
                    <span class="text-ink">
                      {formatDuration(props.durationMs) || "-:--"}
                    </span>
                  </div>
                  <div class="flex justify-between">
                    <span>Format</span>
                    <span class="text-ink">
                      {props.fileFormat.toUpperCase() || "unknown"}
                    </span>
                  </div>
                </div>
              </div>

              <div class="flex flex-col justify-between p-6 md:p-8 relative">
                <div class="space-y-5">
                  <h2 class="text-xl font-semibold text-ink mb-6">
                    Add song
                  </h2>

                  <SongFieldsForm details={details} />
                </div>

                <Show when={saveError()}>
                  <p class="mt-6 text-sm text-danger break-words">{saveError()}</p>
                </Show>

                <div class="mt-10 flex justify-end gap-3">
                  <button
                    onClick={handleCancel}
                    disabled={saving()}
                    class="rounded-lg px-5 h-10 text-sm font-medium text-ink-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-40"
                  >
                    {isDownload() ? "Discard" : "Cancel"}
                  </button>

                  <button
                    onClick={saveTrack}
                    disabled={saving()}
                    class="rounded-lg px-5 h-10 text-sm font-semibold bg-accent text-on-accent
                      transition-colors hover:bg-accent-hover disabled:opacity-40"
                  >
                    {saving() ? "Adding…" : "Add to library"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </Show>
      </Portal>
    );
  };

  return { Modal, openModal, closeModal };
}
