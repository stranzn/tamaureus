import { onCleanup, Show, type JSX, type ParentProps } from "solid-js";
import { Portal } from "solid-js/web";
import ArtBackdrop from "../art-backdrop";
import { MusicNote } from "../icons";
import { useDialog } from "../../store/dialogStore";
import { formatDuration, formatFileSize } from "../../utils/format";

export const cancelButton =
  "rounded-lg px-5 h-10 text-sm font-medium text-ink-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-40";
export const saveButton =
  "rounded-lg px-5 h-10 text-sm font-semibold bg-accent text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-40";

interface Props extends ParentProps {
  title: string;
  cover: string | null;
  fileSize: number;
  durationMs: number;
  fileFormat: string;
  message?: JSX.Element; // above the buttons
  buttons: JSX.Element;
  onDismiss: (how: "escape" | "outside") => void;
}

// one song in a window: its cover and file on the left, `children` on the right.
// For adding a song and for editing one
export default function SongWindow(props: Props) {
  useDialog();
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") props.onDismiss("escape");
  };
  document.addEventListener("keydown", onKeyDown);
  onCleanup(() => document.removeEventListener("keydown", onKeyDown));

  return (
    <Portal>
      {/* top: below the title bar, so the app can still be moved and closed */}
      <div
        onClick={() => props.onDismiss("outside")}
        class="fixed inset-0 top-(--title-bar) z-50 flex items-center justify-center p-4 bg-overlay backdrop-blur-md transition-opacity"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-label={props.title}
          class="w-full max-w-3xl max-h-full overflow-y-auto rounded-xl
            bg-canvas text-ink shadow-2xl border border-line
            md:grid md:grid-cols-[280px_minmax(0,1fr)]
            transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none
            starting:opacity-0 starting:translate-y-2"
        >
          <div class="flex flex-col gap-6 bg-panel p-6 md:border-r md:border-line relative overflow-hidden">
            <ArtBackdrop src={props.cover} class="inset-0" />

            <div class="relative aspect-square w-full overflow-hidden rounded-lg bg-art shadow-cover">
              <Show
                when={props.cover}
                fallback={
                  <div class="flex h-full items-center justify-center text-ink-muted">
                    <MusicNote size={32} />
                  </div>
                }
              >
                {(src) => <img src={src()} alt="" class="h-full w-full object-cover" />}
              </Show>
            </div>

            <div class="relative space-y-2 text-xs font-medium text-ink/80">
              <div class="flex justify-between border-b border-ink/15 pb-2">
                <span>Size</span>
                <span class="text-ink">{props.fileSize > 0 ? formatFileSize(props.fileSize) : "unknown"}</span>
              </div>
              <div class="flex justify-between border-b border-ink/15 pb-2">
                <span>Length</span>
                <span class="text-ink">{formatDuration(props.durationMs)}</span>
              </div>
              <div class="flex justify-between">
                <span>Format</span>
                <span class="text-ink">{props.fileFormat.toUpperCase() || "unknown"}</span>
              </div>
            </div>
          </div>

          <div class="flex flex-col justify-between p-6 md:p-8 relative">
            <div class="space-y-5">
              <h2 class="text-xl font-semibold text-ink mb-6">{props.title}</h2>
              {props.children}
            </div>

            <div>
              {props.message}
              <div class="mt-10 flex justify-end gap-3">{props.buttons}</div>
            </div>
          </div>
        </div>
      </div>
    </Portal>
  );
}
