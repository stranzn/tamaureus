import { onMount, type Component } from "solid-js";
import { deleteFilesOnRemove, toggleDeleteFilesOnRemove, loadSettings } from "../store/settingsStore";

// switch controlling whether removing a song from the library also
// deletes the underlying file from disk. backed by rust settings.txt.
const DeleteFilesToggle: Component = () => {
  onMount(() => {
    loadSettings();
  });

  return (
    <label class="flex items-center justify-between gap-4 py-3 cursor-pointer">
      <span class="flex flex-col gap-0.5">
        <span class="text-sm font-medium text-ink">
          Also delete the file when removing a song
        </span>
        <span class="text-xs text-ink-muted">
          Removes the song from your computer too, not only from the library. This can't be undone.
        </span>
      </span>

      <button
        type="button"
        role="switch"
        aria-checked={deleteFilesOnRemove()}
        aria-label="Also delete the file when removing a song"
        onClick={toggleDeleteFilesOnRemove}
        class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
        classList={{
          "bg-accent": deleteFilesOnRemove(),
          "bg-line-strong": !deleteFilesOnRemove(),
        }}
      >
        <span
          class="inline-block h-4 w-4 transform rounded-full transition-transform"
          classList={{
            "translate-x-6 bg-on-accent": deleteFilesOnRemove(),
            "translate-x-1 bg-canvas": !deleteFilesOnRemove(),
          }}
        />
      </button>
    </label>
  );
};

export default DeleteFilesToggle;