import { Portal } from "solid-js/web";
import {
  Component,
  createSignal,
  For,
  Show,
  onCleanup,
  createEffect,
} from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import type { AlbumMatch } from "../../types/library";

// @ts-expect-error
import ColorThief from "colorthief";

interface ModalProps {
  filePath: string;
  title: string;
  artist: string;
  album: string;
  albumArtist?: string | null;
  trackNumber?: number | null;
  discNumber?: number | null;
  fileFormat: string;
  fileSize: number;
  durationMs: number;
  dateAdded: number;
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
  const [isReady, setIsReady] = createSignal(false);
  const [accentColor, setAccentColor] = createSignal([161, 161, 170]);

  const openModal = () => {
    setIsReady(false);
    setOpen(true);
  };

  const closeModal = () => {
    setOpen(false);
  };

  const rgbString = () => `rgb(${accentColor().join(",")})`;
  const rgbaString = (alpha: number) =>
    `rgba(${accentColor().join(",")}, ${alpha})`;

  // Used only for input border/ring color — keep simple brightness threshold here
  const getBrightness = () => {
    const [r, g, b] = accentColor();
    return (r * 299 + g * 587 + b * 114) / 1000;
  };

  const getRelativeLuminance = (): number => {
    const [r, g, b] = accentColor();
    const [rs, gs, bs] = [r, g, b].map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
  };

  const getUiColor = () => {
    return getBrightness() < 60 ? "rgb(255, 255, 255)" : rgbString();
  };

  const getTextContrastClass = () => {
    const L = getRelativeLuminance();
    const whiteContrast = 1.05 / (L + 0.05);
    const blackContrast = (L + 0.05) / 0.05;
    return whiteContrast >= blackContrast ? "text-white" : "text-black";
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

  const handleImageLoad = (e: Event) => {
    const img = e.target as HTMLImageElement;
    const colorThief = new ColorThief();
    try {
      const color = colorThief.getColor(img);
      setAccentColor(color);
    } catch {
      // keep default accent color
    } finally {
      setIsReady(true);
    }
  };

  const handleImageError = () => {
    setIsReady(true);
  };

  const Modal: Component<ModalProps> = (props) => {
    const [title, setTitle] = createSignal<string>("");
    const [artist, setArtist] = createSignal<string>("");
    const [album, setAlbum] = createSignal<string>("");
    const [albumArtist, setAlbumArtist] = createSignal<string>("");
    const [albumMatch, setAlbumMatch] = createSignal<AlbumMatch>({ status: "none" });
    // suggested album to join; null = keep this song in an album of its own
    const [joinAlbumId, setJoinAlbumId] = createSignal<number | null>(null);
    const [saving, setSaving] = createSignal(false);
    const [saveError, setSaveError] = createSignal<string | null>(null);
    const isDownload = () => props.source === "download";

    createEffect(() => {
      if (!open()) return;

      setTitle(props.title ?? "");
      setArtist(props.artist ?? "");
      setAlbum(props.album ?? "");
      setAlbumArtist(props.albumArtist ?? "");
      setSaveError(null);
    });

    // ask the backend which album these fields lead to. Joining is preselected when it
    // suggests one, and the user's own choice is kept while the suggestions stay the same
    let lookup = 0;
    const lookUpAlbum = async () => {
      const id = ++lookup;
      const suggestedIds = () => {
        const match = albumMatch();
        return match.status === "suggested" ? match.albums.map((a) => a.id).join() : "";
      };
      try {
        const match = await invoke<AlbumMatch>("find_album_match", {
          title: album(),
          artist: artist(),
          albumArtist: albumArtist() || null,
        });
        if (id !== lookup) return; // the fields changed in the meantime
        const before = suggestedIds();
        setAlbumMatch(match);
        if (suggestedIds() !== before) {
          setJoinAlbumId(match.status === "suggested" ? match.albums[0].id : null);
        }
      } catch (err) {
        console.error("Album lookup failed:", err);
      }
    };

    createEffect(() => {
      if (!open()) {
        lookup++;
        setAlbumMatch({ status: "none" });
        setJoinAlbumId(null);
        return;
      }
      album(), artist(), albumArtist(); // look again when one of these changes
      const timer = setTimeout(lookUpAlbum, 200);
      onCleanup(() => clearTimeout(timer));
    });

    const albumFields = () => ({
      album: album(),
      album_artist: albumArtist().trim() || null,
      track_number: props.trackNumber ?? null,
      disc_number: props.discNumber ?? null,
      album_id: joinAlbumId(),
    });

    const saveTrack = async () => {
      if (saving()) return;
      if (isDownload()) {
        if (!title().trim()) {
          setSaveError("Title can't be empty.");
          return;
        }
        setSaving(true);
        setSaveError(null);
        await lookUpAlbum(); // saved right after typing: don't use an outdated match
        try {
          const payload = {
            file_path: props.filePath,
            title: title(),
            artist: artist(),
            ...albumFields(),
            file_format: props.fileFormat,
            file_size: props.fileSize,
            duration_ms: props.durationMs,
            date_added: null, // let the backend default it via current_date_as_int()
            thumbnail_base64: props.thumbnailBase64 || null,
            thumbnail_mime: props.thumbnailMime || null,
          };

          const result = await invoke<{ id: number; duplicate: boolean }>(
            "confirm_track_import",
            { extracted: payload },
          );

          props.onConfirmed?.(result);
          closeModal();
        } catch (err) {
          console.error("Confirm import error:", err);
          setSaveError(`Failed to add track: ${String(err)}`);
        } finally {
          setSaving(false);
        }
        return;
      }

      // local file
      setSaving(true);
      await lookUpAlbum();
      const confirmedPath = await moveFile();

      if (!confirmedPath) {
        alert("Failed to move file to library.");
        setSaving(false);
        return;
      }

      try {
        const payload = {
          file_path: confirmedPath,
          title: title(),
          artist: artist(),
          ...albumFields(),
          file_format: props.fileFormat,
          file_size: props.fileSize,
          duration_ms: props.durationMs,
          date_added: props.dateAdded,
          thumbnail_base64: props.thumbnailBase64,
          thumbnail_mime: props.thumbnailMime,
        };

        const id = await invoke("add_track", { track: payload });
        props.onConfirmed?.({ id: id as number, duplicate: false });
        closeModal();
      } catch (err) {
        console.error("Save error:", err);
        alert("Failed to save track.");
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

    const songCount = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

    const AlbumMatchInfo = () => {
      const existing = () => {
        const match = albumMatch();
        return match.status === "existing" ? match.album : null;
      };
      const suggested = () => {
        const match = albumMatch();
        return match.status === "suggested" ? match.albums : null;
      };
      const Choice = (choice: { id: number | null; children: any }) => (
        <label class="flex items-center gap-2 cursor-pointer text-content">
          <input
            type="radio"
            name="album-choice"
            checked={joinAlbumId() === choice.id}
            onChange={() => setJoinAlbumId(choice.id)}
            class="shrink-0"
            style={{ "accent-color": "var(--accent-ui)" }}
          />
          <span class="min-w-0 break-words">{choice.children}</span>
        </label>
      );

      return (
        <>
          <Show when={existing()}>
            {(match) => (
              <p class="-mt-4 ml-1 text-xs text-secondary break-words">
                Goes into your album "{match().title}" by {match().artist_name} (
                {songCount(match().track_count)}).
              </p>
            )}
          </Show>
          <Show when={suggested()}>
            {(albums) => (
              <div class="-mt-3 space-y-2 rounded-lg border border-muted bg-black/20 p-3 text-xs">
                <p class="text-secondary">
                  You already have an album with this title. Is this song part of it?
                </p>
                <For each={albums()}>
                  {(a) => (
                    <Choice id={a.id}>
                      Yes, add it to "{a.title}" by {a.artist_name} ({songCount(a.track_count)})
                    </Choice>
                  )}
                </For>
                <Choice id={null}>No, it's a different album</Choice>
              </div>
            )}
          </Show>
        </>
      );
    };

    return (
      <Portal>
        <Show when={open()}>
          <div
            onClick={handleDismiss}
            class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md transition-opacity"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                "--accent": rgbString(),
                "--accent-ui": getUiColor(),
                "--accent-dim": rgbaString(0.2),
              }}
              class={`
                w-full max-w-3xl max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl 
                bg-background text-content shadow-2xl 
                border border-muted
                md:grid md:grid-cols-[280px_1fr]
                transition-all duration-500 ease-out
                ${isReady() ? "opacity-100 translate-y-0 scale-100" : "opacity-0 translate-y-4 scale-95"}
              `}
            >
              <div class="flex flex-col gap-6 bg-surface p-6 md:border-r md:border-muted relative overflow-hidden">
                <div
                  class="absolute top-0 left-0 w-full h-full opacity-20 pointer-events-none blur-3xl"
                  style={{
                    background: `radial-gradient(circle at center, var(--accent), transparent 70%)`,
                  }}
                />

                <div class="relative z-10 aspect-square w-full overflow-hidden rounded-lg shadow-lg shadow-black/50">
                  <img
                    crossOrigin="anonymous"
                    src={`data:${props.thumbnailMime};base64,${props.thumbnailBase64}`}
                    alt="cover"
                    onLoad={handleImageLoad}
                    onError={handleImageError}
                    class="h-full w-full object-cover transition-transform duration-500 hover:scale-105"
                  />
                </div>

                <div class="relative z-10 space-y-2 text-xs font-medium text-secondary">
                  <div class="flex justify-between border-b border-muted pb-2">
                    <span>Size</span>
                    <span class="text-content">
                      {formatFileSize(props.fileSize) || "unknown"}
                    </span>
                  </div>
                  <div class="flex justify-between border-b border-muted pb-2">
                    <span>Length</span>
                    <span class="text-content">
                      {formatDuration(props.durationMs) || "-:--"}
                    </span>
                  </div>
                  <div class="flex justify-between">
                    <span>Format</span>
                    <span class="text-content">
                      {props.fileFormat.toUpperCase() || "unknown"}
                    </span>
                  </div>
                </div>
              </div>

              <div class="flex flex-col justify-between p-6 md:p-8 relative">
                <div class="space-y-5">
                  <h2 class="text-xl font-bold tracking-tight text-content mb-6">
                    Edit Metadata
                  </h2>

                  <div class="group space-y-1">
                    <label class="text-[10px] uppercase tracking-wider text-secondary font-bold ml-1">
                      Title
                    </label>
                    <input
                      type="text"
                      value={title() ?? ""}
                      onInput={(e) => setTitle(e.currentTarget.value)}
                      placeholder="Add title..."
                      class="w-full rounded-lg bg-black/20 border border-muted px-4 py-3 text-sm text-content placeholder-secondary focus:bg-black/40 focus:outline-none transition-all duration-300 focus:ring-1"
                      style={{
                        "--tw-ring-color": "var(--accent-ui)",
                        "border-color": "var(--accent-ui)",
                      }}
                    />
                  </div>

                  <div class="space-y-1">
                    <label class="text-[10px] uppercase tracking-wider text-secondary font-bold ml-1">
                      Artist
                    </label>
                    <input
                      type="text"
                      value={artist() ?? ""}
                      onInput={(e) => setArtist(e.currentTarget.value)}
                      placeholder="Add artist..."
                      class="w-full rounded-lg bg-black/20 border border-muted px-4 py-3 text-sm text-content placeholder-secondary focus:bg-black/40 focus:outline-none transition-all duration-300 focus:ring-1"
                      style={{
                        "--tw-ring-color": "var(--accent-ui)",
                        "border-color": "var(--accent-ui)",
                      }}
                    />
                  </div>

                  <div class="space-y-1">
                    <label class="text-[10px] uppercase tracking-wider text-secondary font-bold ml-1">
                      Album
                    </label>
                    <input
                      type="text"
                      value={album() ?? ""}
                      onInput={(e) => setAlbum(e.currentTarget.value)}
                      placeholder="Add album..."
                      class="w-full rounded-lg bg-black/20 border border-muted px-4 py-3 text-sm text-content placeholder-secondary focus:bg-black/40 focus:outline-none transition-all duration-300 focus:ring-1"
                      style={{
                        "--tw-ring-color": "var(--accent-ui)",
                        "border-color": "var(--accent-ui)",
                      }}
                    />
                  </div>

                  <AlbumMatchInfo />

                  <div class="space-y-1">
                    <label class="text-[10px] uppercase tracking-wider text-secondary font-bold ml-1">
                      Album artist
                    </label>
                    <input
                      type="text"
                      value={albumArtist()}
                      onInput={(e) => setAlbumArtist(e.currentTarget.value)}
                      placeholder="Optional, for albums with several artists..."
                      class="w-full rounded-lg bg-black/20 border border-muted px-4 py-3 text-sm text-content placeholder-secondary focus:bg-black/40 focus:outline-none transition-all duration-300 focus:ring-1"
                      style={{
                        "--tw-ring-color": "var(--accent-ui)",
                        "border-color": "var(--accent-ui)",
                      }}
                    />
                  </div>
                </div>

                <Show when={saveError()}>
                  <p class="mt-6 text-sm text-red-400 break-words">{saveError()}</p>
                </Show>

                <div class="mt-10 flex justify-end gap-3">
                  <button
                    onClick={handleCancel}
                    disabled={saving()}
                    class="rounded-full px-6 py-2.5 text-sm font-medium text-secondary transition-colors hover:bg-muted hover:text-content disabled:opacity-40"
                  >
                    {isDownload() ? "Discard" : "Cancel"}
                  </button>

                  <button
                    onClick={saveTrack}
                    disabled={saving()}
                    style={{
                      "background-color": "var(--accent)",
                      "box-shadow": "0 10px 30px -10px var(--accent)",
                    }}
                    class={`
                      rounded-full px-8 py-2.5 text-sm font-bold
                      transition-all hover:scale-105 hover:brightness-110
                      ${getTextContrastClass()} 
                    `}
                  >
                    {isDownload()
                      ? saving()
                        ? "Adding..."
                        : "Add to Library"
                      : "Save Changes"}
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
