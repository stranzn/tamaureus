import { Show } from "solid-js";
import {
  WarningCircle,
  CircleNotch,
  DownloadSimple,
  ArrowCounterClockwise,
  X,
} from "../icons";
import ThumbCell from "../playlist/ThumbCell";
import ProgressBar, { explainError, iconButton, smallButton } from "./shared";
import { ytdlpStore, type DownloadJob } from "../../store/ytdlpStore";
import { imageUrl } from "../../utils/image";

function statusLabel(job: DownloadJob): string {
  switch (job.status) {
    case "queued":
      return "Waiting";
    case "downloading":
      if (job.stage === "processing") return "Converting…";
      if (job.stage === "starting") return "Starting…";
      return job.percent !== null ? `${Math.floor(job.percent)}%` : "Downloading…";
    case "ready":
      return "Ready to review";
    case "adding":
      return "Adding…";
    case "done":
      return "Added";
    case "duplicate":
      return "Already in library";
    case "discarded":
      return "Discarded";
    case "cancelled":
      return "Cancelled";
    case "error":
      return "Failed";
  }
}

function statusColor(job: DownloadJob): string {
  switch (job.status) {
    case "done":
      return "text-success";
    case "ready":
      return "text-warning";
    case "error":
      return "text-danger";
    default:
      return "text-ink-muted";
  }
}

export default function JobRow(props: { job: DownloadJob; onReview: (id: string) => void }) {
  const job = () => props.job;
  const canReview = () => job().status === "ready";

  return (
    <li class="py-3 space-y-2">
      <div class="flex items-center gap-3">
        {/* the cover, once it's there */}
        <Show
          when={job().track}
          fallback={
            <div class="flex size-9 shrink-0 items-center justify-center rounded-md bg-art text-ink-muted">
              <Show when={job().status === "downloading"}>
                <CircleNotch size={16} class="animate-spin" />
              </Show>
              <Show when={job().status === "error"}>
                <WarningCircle size={16} class="text-danger" />
              </Show>
              <Show when={job().status !== "downloading" && job().status !== "error"}>
                <DownloadSimple size={16} />
              </Show>
            </div>
          }
        >
          {(track) => (
            <ThumbCell
              src={
                track().thumbnail_base64
                  ? imageUrl(track().thumbnail_base64!, track().thumbnail_mime)
                  : null
              }
              title={track().title}
            />
          )}
        </Show>

        {/* the button next to it does the same, for the keyboard */}
        <div
          class="min-w-0 flex-1"
          classList={{ "cursor-pointer": canReview() }}
          title={job().url}
          onClick={() => canReview() && props.onReview(job().id)}
        >
          <p class="text-sm font-medium text-ink truncate">
            {job().track?.title || job().sameSong?.title || job().url}
          </p>
          <Show when={job().track}>
            {(track) => (
              <p class="text-xs text-ink-muted truncate">{track().artist || "Unknown Artist"}</p>
            )}
          </Show>
          {/* it wasn't downloaded, as this is the song in the library */}
          <Show when={!job().track && job().sameSong}>
            {(song) => (
              <p class="text-xs text-ink-muted truncate">{song().artist_name || "Unknown Artist"}</p>
            )}
          </Show>
          <Show when={job().status === "error"}>
            <p class="text-xs text-ink-muted">{explainError(job().error ?? "")}</p>
          </Show>
          <Show when={job().playlistUrl}>
            {(url) => (
              <button
                class="text-xs font-medium text-accent hover:text-accent-hover transition-colors"
                onClick={(e) => {
                  e.stopPropagation(); // not the review
                  ytdlpStore.loadPlaylist(url());
                }}
              >
                Get the whole playlist
              </button>
            )}
          </Show>
        </div>

        <span class={`text-xs font-medium shrink-0 tabular-nums ${statusColor(job())}`}>
          {statusLabel(job())}
        </span>

        <div class="flex items-center gap-1 shrink-0">
          <Show when={canReview()}>
            <button class={smallButton} onClick={() => props.onReview(job().id)}>
              Review
            </button>
          </Show>
          <Show when={job().status === "duplicate" && !job().track}>
            <button
              class={smallButton}
              disabled={!ytdlpStore.isReady()}
              onClick={() => ytdlpStore.downloadAnyway(job().id)}
            >
              Download anyway
            </button>
          </Show>
          <Show when={job().status === "error" || job().status === "cancelled"}>
            <button
              class={iconButton}
              title="Try again"
              aria-label="Try again"
              disabled={!ytdlpStore.isReady()}
              onClick={() => ytdlpStore.retry(job().id)}
            >
              <ArrowCounterClockwise size={16} />
            </button>
          </Show>
          <Show when={job().status === "downloading" || job().status === "queued"}>
            <button
              class={iconButton}
              title="Cancel"
              aria-label="Cancel"
              onClick={() => ytdlpStore.cancel(job().id)}
            >
              <X size={16} />
            </button>
          </Show>
          <Show when={ytdlpStore.isFinished(job())}>
            <button
              class={iconButton}
              title="Remove from list"
              aria-label="Remove from list"
              onClick={() => ytdlpStore.dismiss(job().id)}
            >
              <X size={16} />
            </button>
          </Show>
        </div>
      </div>

      <Show when={job().status === "downloading"}>
        <ProgressBar percent={job().stage === "downloading" ? job().percent : null} />
      </Show>

      <Show when={job().status === "error" && job().error}>
        <details class="pl-12 text-xs text-ink-muted">
          <summary class="w-fit cursor-pointer select-none hover:text-ink transition-colors">
            Details
          </summary>
          <p class="mt-1 whitespace-pre-wrap wrap-anywhere select-text">{job().error}</p>
        </details>
      </Show>
    </li>
  );
}
