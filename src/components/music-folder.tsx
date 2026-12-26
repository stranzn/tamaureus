import { createSignal, onMount, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { formatFileSize } from "../utils/format";
import { smallButton } from "./download/shared";

type Folder = {
  path: string;
  size?: number | null; // null = the folder isn't there, undefined = still being added up
};

// where the music is, how much space it takes up, and a button to use another folder
export default function MusicFolder() {
  const [folder, setFolder] = createSignal<Folder | null>(null);
  const [changing, setChanging] = createSignal(false);
  const [error, setError] = createSignal("");
  let lastLoad = 0;

  const loadFolder = async () => {
    // adding up a large folder takes a while, it may have been changed by then
    const load = ++lastLoad;
    try {
      const result = await invoke<Folder>("get_music_folder");
      if (load === lastLoad) setFolder(result);
    } catch (err) {
      console.error("Failed to read the music folder:", err);
    }
  };

  onMount(loadFolder);

  const changeFolder = async () => {
    if (changing()) return;
    setChanging(true);
    setError("");
    try {
      const path = await open({
        directory: true,
        multiple: false,
        title: "Choose your music folder",
        defaultPath: folder()?.path,
      });
      if (!path || path === folder()?.path) return;

      await invoke("save_music_dir", { path });
      setFolder({ path });
      loadFolder();
    } catch (err) {
      console.error("Failed to change the music folder:", err);
      setError("Couldn't change the music folder. Try again or choose another one");
    } finally {
      setChanging(false);
    }
  };

  return (
    <div class="flex items-center justify-between gap-4 py-3">
      <div class="flex min-w-0 flex-col gap-0.5">
        <span class="text-sm font-medium text-ink">Music folder</span>
        <span class="text-xs text-pretty text-ink-muted">
          New songs are kept here. If you change it, the songs you already have stay where they are
        </span>
        {/* the space is kept while it's loading, so the page doesn't jump */}
        <span class="min-h-4 text-xs text-ink wrap-anywhere select-text">{folder()?.path}</span>
        <Show when={error()}>
          <span class="text-xs text-danger">{error()}</span>
        </Show>
      </div>
      <div class="flex shrink-0 items-center gap-3">
        <Show when={folder()?.size !== undefined}>
          <span
            class="text-sm tabular-nums"
            classList={{
              "text-danger": folder()!.size === null,
              "text-ink": folder()!.size !== null,
            }}
          >
            {folder()!.size === null ? "Folder not found" : formatFileSize(folder()!.size!)}
          </span>
        </Show>
        <button type="button" onClick={changeFolder} disabled={changing()} class={smallButton}>
          Change
        </button>
      </div>
    </div>
  );
}
