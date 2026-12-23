import { createSignal, onMount, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useNavigate } from "@solidjs/router";
import { useAppState } from "../App";
import uma from "../assets/default-cover.gif";

const primaryButton =
  "h-10 rounded-lg px-5 text-sm font-semibold bg-accent text-on-accent transition-colors hover:bg-accent-hover";

export default function Setup() {
  const [directory, setDirectory] = createSignal("");
  const [error, setError] = createSignal("");
  const { hasMusicDir, setHasMusicDir } = useAppState();
  const navigate = useNavigate();

  // Guard: If user manually types /setup but is already configured
  onMount(() => {
    if (hasMusicDir()) {
      navigate("/", { replace: true });
    }
  });

  const chooseFolder = async () => {
    try {
      const result = await open({
        directory: true,
        multiple: false,
        title: "Choose your music folder",
      });

      if (result && typeof result === "string") {
        setDirectory(result);
        setError("");
      }
    } catch (err) {
      console.error("Dialog error:", err);
      setError("Couldn't open the folder picker");
    }
  };

  const continueApp = async () => {
    const path = directory();
    if (!path) return;

    try {
      // 1. Save to Rust backend
      await invoke("save_music_dir", { path });

      // 2. Update Global UI State
      setHasMusicDir(true);

      // 3. Navigate to Library
      navigate("/", { replace: true });
    } catch (err) {
      console.error("Save error:", err);
      setError("Couldn't save this folder. Try again or choose another one");
    }
  };

  return (
    <div class="flex items-center gap-12 p-8 max-md:flex-col max-md:gap-6">
      <img src={uma} alt="" class="size-72 shrink-0 object-contain max-md:size-48" />

      <div class="w-80">
        <h1 class="text-3xl font-bold text-ink">Where's your music?</h1>
        <p class="mt-3 text-sm text-ink-muted">
          Pick a folder for it. Songs you add or download are kept there.
        </p>

        <Show
          when={directory()}
          fallback={
            <button onClick={chooseFolder} class={`mt-8 ${primaryButton}`}>
              Choose folder
            </button>
          }
        >
          <div class="mt-8 flex items-center justify-between gap-3 rounded-lg border border-line bg-field py-2 pl-3 pr-2">
            <p class="min-w-0 text-sm text-ink wrap-anywhere">{directory()}</p>
            <button
              onClick={chooseFolder}
              class="shrink-0 h-8 rounded-md px-3 text-xs font-semibold text-ink-muted transition-colors hover:bg-raised hover:text-ink"
            >
              Change
            </button>
          </div>
          <button onClick={continueApp} class={`mt-3 ${primaryButton}`}>
            Start listening
          </button>
        </Show>

        <Show when={error()}>
          <p class="mt-3 text-sm text-danger">{error()}</p>
        </Show>
      </div>
    </div>
  );
}
