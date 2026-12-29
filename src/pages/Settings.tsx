import ThemeToggle from "../components/theme-toggle";
import DeleteFilesToggle from "../components/delete-file-toggle";
import Hotkeys from "../components/hotkeys";
import MusicFolder from "../components/music-folder";
import SettingSelect from "../components/setting-select";
import { setZoom, zoom, ZOOM_LEVELS } from "../store/zoomStore";
import { MOD_KEY } from "../utils/platform";

const ZOOM_OPTIONS = ZOOM_LEVELS.map((level) => ({
  value: String(level),
  label: `${Math.round(level * 100)}%`,
}));

export default function Settings() {
  return (
    <main class="h-full px-6 py-5 overflow-y-auto pb-32">
      <div class="mx-auto max-w-2xl">
        <h1 class="text-2xl font-bold text-ink">Settings</h1>

        <h2 class="mt-8 text-base font-semibold text-ink">Appearance</h2>
        <ThemeToggle />
        <SettingSelect
          label="Interface size"
          description={`Also ${MOD_KEY} and + or -, and ${MOD_KEY} 0 for 100%. In a small window it only gets as large as fits`}
          value={String(zoom())}
          options={ZOOM_OPTIONS}
          onChange={(value) => setZoom(Number(value))}
        />

        <h2 class="mt-8 text-base font-semibold text-ink">Library</h2>
        <MusicFolder />
        <DeleteFilesToggle />

        <Hotkeys />
      </div>
    </main>
  );
}
