import { onMount } from "solid-js";
import SettingSwitch from "./setting-switch";
import { deleteFilesOnRemove, toggleDeleteFilesOnRemove, loadSettings } from "../store/settingsStore";

// whether removing a song from the library also deletes the underlying file from disk.
// backed by rust settings.txt.
export default function DeleteFilesToggle() {
  onMount(() => {
    loadSettings();
  });

  return (
    <SettingSwitch
      label="Also delete the file when removing a song"
      description="Removes the song from your computer too, not only from the library. This can't be undone."
      checked={deleteFilesOnRemove()}
      onToggle={toggleDeleteFilesOnRemove}
    />
  );
}
