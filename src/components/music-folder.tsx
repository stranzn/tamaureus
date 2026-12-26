import { createSignal, onMount, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { formatFileSize } from "../utils/format";

// where the music is, and how much space it takes up
export default function MusicFolder() {
  const [folder, setFolder] = createSignal<{ path: string; size: number | null } | null>(null);

  onMount(async () => {
    try {
      setFolder(await invoke<{ path: string; size: number | null }>("get_music_folder"));
    } catch (err) {
      console.error("Failed to read the music folder:", err);
    }
  });

  return (
    <div class="flex items-center justify-between gap-4 py-3">
      <div class="flex min-w-0 flex-col gap-0.5">
        <span class="text-sm font-medium text-ink">Music folder</span>
        {/* the space is kept while it's loading, so the page doesn't jump */}
        <span class="min-h-4 text-xs text-ink-muted wrap-anywhere select-text">
          {folder()?.path}
        </span>
      </div>
      <Show when={folder()}>
        {(folder) => (
          <span class="shrink-0 text-sm text-ink tabular-nums">
            {folder().size === null ? "Folder not found" : formatFileSize(folder().size!)}
          </span>
        )}
      </Show>
    </div>
  );
}
