import { onMount } from "solid-js";
import SettingSwitch from "./setting-switch";
import { TRASH } from "../utils/platform";
import { deleteFilesOnRemove, toggleDeleteFilesOnRemove, loadSettings } from "../store/settingsStore";

// whether removing a song from the library also moves its file to the trash.
// backed by rust settings.txt.
export default function DeleteFilesToggle() {
  onMount(() => {
    loadSettings();
  });

  return (
    <SettingSwitch
      label="Also delete the file when removing a song"
      description={`Moves the song's file to the ${TRASH}, and doesn't only remove it from the library`}
      checked={deleteFilesOnRemove()}
      onToggle={toggleDeleteFilesOnRemove}
    />
  );
}
