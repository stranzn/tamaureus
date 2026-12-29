import ThemeToggle from "../components/theme-toggle";
import DeleteFilesToggle from "../components/delete-file-toggle";
import Hotkeys from "../components/hotkeys";
import MusicFolder from "../components/music-folder";
import SettingSelect from "../components/setting-select";
import { corner, CORNERS, setCorner, type Corner } from "../store/cornerStore";
import { setZoom, zoom, ZOOM_LEVELS } from "../store/zoomStore";
import { MOD_KEY } from "../utils/platform";

const ZOOM_OPTIONS = ZOOM_LEVELS.map((level) => ({
  value: String(level),
  label: `${Math.round(level * 100)}%`,
}));

export default function Settings() {
  return (
    <main class="h-full px-6 pt-1 overflow-y-auto pb-32 [scrollbar-gutter:stable]">
      {/* as wide as Download, so nothing moves between the two. scrollbar-gutter: also when only
          one of them scrolls */}
      <div class="mx-auto max-w-4xl">
        {/* not shown, see Library.tsx */}
        <h1 class="sr-only">Settings</h1>

        <h2 class="text-base font-semibold text-ink">Appearance</h2>
        <ThemeToggle />
        <SettingSelect
          label="Interface size"
          description={`Also ${MOD_KEY} and + or -, and ${MOD_KEY} 0 for 100%. In a small window it only gets as large as fits`}
          value={String(zoom())}
          options={ZOOM_OPTIONS}
          onChange={(value) => setZoom(Number(value))}
        />
        <SettingSelect
          label="Page corner"
          description="The line under the logo curves into the menu, or runs straight across"
          value={corner()}
          options={CORNERS}
          onChange={(value) => setCorner(value as Corner)}
        />

        <h2 class="mt-8 text-base font-semibold text-ink">Library</h2>
        <MusicFolder />
        <DeleteFilesToggle />

        <Hotkeys />
      </div>
    </main>
  );
}
