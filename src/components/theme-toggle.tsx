import { Show } from "solid-js";
import SettingSelect from "./setting-select";
import { smallButton } from "./download/shared";
import {
  createTheme,
  customTheme,
  customThemes,
  isEditingTheme,
  openThemeEditor,
  setTheme,
  theme,
  THEME_OPTIONS,
} from "../store/themeStore";

export default function ThemeToggle() {
  const options = () => [
    ...THEME_OPTIONS,
    ...customThemes().map((t) => ({ value: t.id, label: t.name.trim() || "Unnamed theme" })),
  ];

  return (
    <>
      <SettingSelect
        label="Theme"
        description="System follows the light or dark setting of your computer"
        value={theme()}
        options={options()}
        onChange={setTheme}
      />
      <div class="flex items-center justify-between gap-4 py-3">
        <div class="flex min-w-0 flex-col gap-0.5">
          <span class="text-sm font-medium text-ink">Custom themes</span>
          <span class="text-xs text-pretty text-ink-muted">
            A new one starts as a copy of the theme above
          </span>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <Show when={customTheme()}>
            <button class={smallButton} disabled={isEditingTheme()} onClick={openThemeEditor}>
              Edit
            </button>
          </Show>
          <button class={smallButton} disabled={isEditingTheme()} onClick={createTheme}>
            New theme
          </button>
        </div>
      </div>
    </>
  );
}
