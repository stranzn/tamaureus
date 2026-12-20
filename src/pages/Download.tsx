import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  LoaderCircle,
  Pencil,
  RotateCcw,
  X,
} from "lucide-solid";
import {
  ytdlpStore,
  type DownloadJob,
  type ToolStatus,
} from "../store/ytdlpStore";
import { musicUpload } from "../components/modals/music_upload";

const TOOL_DESCRIPTIONS: Record<ToolStatus["tool"], string> = {
  ytdlp: "Fetches audio from YouTube, SoundCloud, Bandcamp and more.",
  ffmpeg: "Converts downloads to MP3 and embeds the cover art.",
  js: "Needed by yt-dlp for YouTube. Optional, but downloads may fail without it.",
};

const formatBytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

function ProgressBar(props: { percent: number | null }) {
  return (
    <div class="w-full bg-muted rounded-full h-1.5 overflow-hidden">
      <Show
        when={props.percent !== null}
        fallback={
          <div
            class="h-1.5 w-1/3 rounded-full animate-pulse"
            style={{ "background-color": "var(--color-accent)" }}
          />
        }
      >
        <div
          class="h-1.5 rounded-full transition-all duration-300"
          style={{
            "background-color": "var(--color-accent)",
            width: `${props.percent}%`,
          }}
        />
      </Show>
    </div>
  );
}

function ToolRow(props: { tool: ToolStatus }) {
  const installing = () => ytdlpStore.state.installing?.tool === props.tool.tool;
  const progress = () => {
    const p = ytdlpStore.state.installing;
    return p && p.total > 0 ? (p.downloaded / p.total) * 100 : null;
  };

  const statusText = () => {
    const t = props.tool;
    if (t.source === "managed") return t.version ? `Installed · ${t.version}` : "Installed";
    if (t.source === "system") return `Using system ${t.program ?? ""}`.trim();
    return t.required ? "Missing" : "Not found";
  };

  return (
    <div class="rounded-lg bg-black/20 border border-muted px-4 py-3 space-y-2">
      <div class="flex items-center justify-between gap-4">
        <div class="min-w-0">
          <p class="text-sm text-content font-medium">
            {props.tool.label}
            <Show when={!props.tool.required}>
              <span class="ml-2 text-[10px] uppercase tracking-wider text-secondary">
                recommended
              </span>
            </Show>
          </p>
          <p class="text-xs text-secondary">{TOOL_DESCRIPTIONS[props.tool.tool]}</p>
        </div>

        <div class="flex items-center gap-3 shrink-0">
          <span
            class={`text-xs font-medium ${
              props.tool.source
                ? "text-emerald-400"
                : props.tool.required
                  ? "text-red-400"
                  : "text-yellow-400"
            }`}
            title={props.tool.path ?? undefined}
          >
            {statusText()}
          </span>

          <Show when={props.tool.installable && props.tool.source !== "managed"}>
            <button
              class="rounded-full px-4 py-1.5 text-xs font-bold text-white transition-all hover:brightness-110 disabled:opacity-40"
              style={{ "background-color": "var(--color-accent)" }}
              disabled={!!ytdlpStore.state.installing}
              onClick={() => ytdlpStore.installTools([props.tool.tool])}
              title={
                props.tool.source === "system"
                  ? "Download a copy managed and kept up to date by this app"
                  : undefined
              }
            >
              {props.tool.source === "system" ? "Use app copy" : "Install"}
            </button>
          </Show>
        </div>
      </div>

      <Show when={installing()}>
        <div class="space-y-1">
          <ProgressBar percent={progress()} />
          <p class="text-[11px] text-secondary">
            {ytdlpStore.state.installing?.stage === "installing"
              ? "Installing..."
              : ytdlpStore.state.installing && ytdlpStore.state.installing.total > 0
                ? `Downloading ${formatBytes(ytdlpStore.state.installing.downloaded)} of ${formatBytes(ytdlpStore.state.installing.total)}`
                : "Downloading..."}
          </p>
        </div>
      </Show>
    </div>
  );
}

function SetupPanel() {
  const deps = () => ytdlpStore.state.dependencies;
  const ready = () => deps()?.ready ?? false;
  const missing = () => ytdlpStore.missingTools();
  const [expanded, setExpanded] = createSignal(false);
  const update = () => ytdlpStore.state.ytdlpUpdate;

  // collapsed once everything required is there, unless something still needs attention
  const showDetails = () =>
    !ready() || expanded() || !!ytdlpStore.state.installing || !!ytdlpStore.state.installError;

  return (
    <div class="space-y-3">
      <Show when={ytdlpStore.state.dependencyError}>
        <p class="text-sm text-red-400">{ytdlpStore.state.dependencyError}</p>
      </Show>

      <Show when={!ready() && deps()}>
        <div class="rounded-lg bg-black/20 border border-yellow-600/40 p-4 space-y-3">
          <p class="text-sm text-content">
            Downloading needs a few helper programs. They're installed into this app's data
            folder and don't affect the rest of your system.
          </p>
          <Show when={missing().length > 0}>
            <button
              class="rounded-full px-5 py-2 text-sm font-bold text-white transition-all hover:scale-105 hover:brightness-110 disabled:opacity-40 disabled:hover:scale-100"
              style={{ "background-color": "var(--color-accent)" }}
              disabled={!!ytdlpStore.state.installing}
              onClick={() => ytdlpStore.installTools()}
            >
              {ytdlpStore.state.installing ? "Installing..." : "Install missing components"}
            </button>
          </Show>
        </div>
      </Show>

      <Show when={ready() && update()?.needs_update}>
        <div class="flex items-center justify-between rounded-lg bg-black/20 border border-muted px-4 py-3">
          <p class="text-sm text-secondary">
            yt-dlp update available:{" "}
            <span class="text-content">{update()?.current_version}</span> →{" "}
            <span class="text-content">{update()?.latest_version}</span>
          </p>
          <button
            class="rounded-full px-4 py-1.5 text-xs font-bold text-white transition-all hover:brightness-110 disabled:opacity-40"
            style={{ "background-color": "var(--color-accent)" }}
            disabled={
              !!ytdlpStore.state.installing ||
              ytdlpStore.state.jobs.some((j) => j.status === "downloading")
            }
            title="Finish running downloads first"
            onClick={() => ytdlpStore.installTools(["ytdlp"])}
          >
            Update
          </button>
        </div>
      </Show>

      <Show when={ready()}>
        <button
          class="flex items-center gap-1 text-[10px] uppercase tracking-wider text-secondary font-bold ml-1 hover:text-content transition-colors"
          onClick={() => setExpanded(!expanded())}
        >
          Components
          <ChevronDown
            size={12}
            class={`transition-transform ${showDetails() ? "rotate-180" : ""}`}
          />
        </button>
      </Show>

      <Show when={showDetails() && deps()}>
        <div class="space-y-2">
          <For each={deps()!.tools}>{(tool) => <ToolRow tool={tool} />}</For>
        </div>
      </Show>

      <Show when={ytdlpStore.state.installError}>
        <p class="text-sm text-red-400 break-words">{ytdlpStore.state.installError}</p>
      </Show>
    </div>
  );
}

function statusLabel(job: DownloadJob): string {
  switch (job.status) {
    case "queued":
      return "queued";
    case "downloading":
      if (job.stage === "processing") return "converting...";
      if (job.stage === "starting") return "starting...";
      return job.percent !== null ? `${Math.floor(job.percent)}%` : "downloading...";
    case "ready":
      return "ready to review";
    case "done":
      return "added";
    case "duplicate":
      return "already in library";
    case "discarded":
      return "discarded";
    case "cancelled":
      return "cancelled";
    case "error":
      return "failed";
  }
}

function statusColor(status: DownloadJob["status"]): string {
  switch (status) {
    case "done":
      return "text-emerald-400";
    case "ready":
    case "duplicate":
      return "text-yellow-400";
    case "error":
      return "text-red-400";
    default:
      return "text-secondary";
  }
}

const iconButton =
  "p-1.5 rounded-lg text-secondary hover:text-content hover:bg-muted/50 transition-colors";

function JobRow(props: { job: DownloadJob; onReview: (id: string) => void }) {
  const job = () => props.job;

  return (
    <li class="rounded-lg bg-black/20 border border-muted px-4 py-3 space-y-2">
      <div class="flex items-center gap-3">
        <Show when={job().status === "downloading" || job().status === "queued"}>
          <LoaderCircle size={16} class="shrink-0 text-secondary animate-spin" />
        </Show>
        <Show when={job().status === "done"}>
          <CircleCheck size={16} class="shrink-0 text-emerald-400" />
        </Show>
        <Show when={job().status === "error"}>
          <CircleAlert size={16} class="shrink-0 text-red-400" />
        </Show>

        <div class="min-w-0 flex-1">
          <p class="text-sm text-content truncate" title={job().url}>
            {job().track ? `${job().track!.artist || "Unknown Artist"} - ${job().track!.title}` : job().url}
          </p>
        </div>

        <span class={`text-xs font-medium shrink-0 ${statusColor(job().status)}`}>
          {statusLabel(job())}
        </span>

        <div class="flex items-center gap-1 shrink-0">
          <Show when={job().status === "ready"}>
            <button class={iconButton} title="Review and add" onClick={() => props.onReview(job().id)}>
              <Pencil size={14} />
            </button>
          </Show>
          <Show when={job().status === "error" || job().status === "cancelled"}>
            <button
              class={iconButton}
              title="Retry"
              disabled={!ytdlpStore.isReady()}
              onClick={() => ytdlpStore.retry(job().id)}
            >
              <RotateCcw size={14} />
            </button>
          </Show>
          <Show when={job().status === "downloading" || job().status === "queued"}>
            <button class={iconButton} title="Cancel" onClick={() => ytdlpStore.cancel(job().id)}>
              <X size={14} />
            </button>
          </Show>
          <Show when={ytdlpStore.isFinished(job())}>
            <button class={iconButton} title="Remove from list" onClick={() => ytdlpStore.dismiss(job().id)}>
              <X size={14} />
            </button>
          </Show>
        </div>
      </div>

      <Show when={job().status === "downloading"}>
        <ProgressBar percent={job().stage === "downloading" ? job().percent : null} />
      </Show>

      <Show when={job().status === "error" && job().error}>
        <p class="text-xs text-red-400 break-words whitespace-pre-wrap">{job().error}</p>
      </Show>
    </li>
  );
}

export default function DownloadPage() {
  const [input, setInput] = createSignal("");
  const [inputError, setInputError] = createSignal<string | null>(null);
  const [reviewingId, setReviewingId] = createSignal<string | null>(null);

  const { Modal, openModal } = musicUpload();

  const jobs = () => ytdlpStore.state.jobs;
  const reviewing = createMemo(() => {
    const id = reviewingId();
    return id ? (jobs().find((j) => j.id === id && j.status === "ready") ?? null) : null;
  });
  const readyCount = () => jobs().filter((j) => j.status === "ready").length;
  const hasFinished = () => jobs().some((j) => ytdlpStore.isFinished(j));

  const review = (id: string) => {
    setReviewingId(id);
    openModal();
  };

  // open the review dialog automatically when a download finishes (one at a time),
  // but never re-open one the user deliberately closed
  const offered = new Set<string>();
  createEffect(
    on(
      () => jobs().filter((j) => j.status === "ready").map((j) => j.id),
      (readyIds) => {
        if (reviewingId()) return;
        const next = [...readyIds].reverse().find((id) => !offered.has(id));
        if (next) {
          offered.add(next);
          review(next);
        }
      },
    ),
  );

  const closeReview = () => {
    setReviewingId(null);
    // move on to the next finished download, if any
    const next = [...jobs()]
      .reverse()
      .find((j) => j.status === "ready" && !offered.has(j.id));
    if (next) {
      offered.add(next.id);
      queueMicrotask(() => review(next.id));
    }
  };

  const handleSubmit = (e: SubmitEvent) => {
    e.preventDefault();
    setInputError(null);
    if (!input().trim()) return;

    const added = ytdlpStore.enqueue(input());
    if (added === 0) {
      setInputError("Paste a full link starting with http:// or https://");
      return;
    }
    setInput("");
  };

  return (
    <div class="max-w-2xl mx-auto p-6 space-y-6">
      <Show when={reviewing()}>
        {(job) => (
          <Modal
            filePath={job().track!.file_path}
            title={job().track!.title}
            artist={job().track!.artist}
            artists={job().track!.artists}
            album={job().track!.album}
            albumArtist={job().track!.album_artist}
            albumArtists={job().track!.album_artists}
            trackNumber={job().track!.track_number}
            discNumber={job().track!.disc_number}
            fileFormat={job().track!.file_format}
            fileSize={job().track!.file_size}
            durationMs={job().track!.duration_ms}
            thumbnailBase64={job().track!.thumbnail_base64 ?? ""}
            thumbnailMime={job().track!.thumbnail_mime ?? ""}
            source="download"
            onConfirmed={(result) => {
              ytdlpStore.markImported(job().id, result.duplicate);
              closeReview();
            }}
            onCancelled={() => {
              ytdlpStore.markDiscarded(job().id);
              closeReview();
            }}
            onClosed={() => setReviewingId(null)}
          />
        )}
      </Show>

      <div class="rounded-2xl bg-surface border border-muted p-6 space-y-6">
        <h1 class="text-xl font-bold tracking-tight text-content">Download</h1>

        <SetupPanel />

        <form onSubmit={handleSubmit} class="space-y-1">
          <label class="text-[10px] uppercase tracking-wider text-secondary font-bold ml-1">
            Link
          </label>
          <div class="flex gap-2">
            <input
              type="text"
              value={input()}
              onInput={(e) => setInput(e.currentTarget.value)}
              placeholder={
                ytdlpStore.isReady()
                  ? "paste a link (or several, separated by spaces)..."
                  : "install the missing components first..."
              }
              disabled={!ytdlpStore.isReady()}
              class="flex-1 rounded-lg bg-black/20 border border-muted px-4 py-3 text-sm text-content placeholder-secondary focus:bg-black/40 focus:outline-none transition-all duration-300 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!ytdlpStore.isReady() || !input().trim()}
              class="rounded-full px-6 py-2.5 text-sm font-bold text-white transition-all hover:scale-105 hover:brightness-110 disabled:opacity-40 disabled:hover:scale-100"
              style={{ "background-color": "var(--color-accent)" }}
            >
              Download
            </button>
          </div>
          <Show when={inputError()}>
            <p class="text-sm text-red-400 ml-1">{inputError()}</p>
          </Show>
          <p class="text-[11px] text-secondary ml-1">
            Playlist links download only their first song.
          </p>
        </form>
      </div>

      <Show when={jobs().length > 0}>
        <div class="rounded-2xl bg-surface border border-muted p-6 space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-[10px] uppercase tracking-wider text-secondary font-bold ml-1">
              Downloads
              <Show when={readyCount() > 0}>
                <span class="ml-2 text-yellow-400">{readyCount()} waiting for review</span>
              </Show>
            </h2>
            <Show when={hasFinished()}>
              <button
                class="text-xs text-secondary hover:text-content transition-colors"
                onClick={() => ytdlpStore.clearFinished()}
              >
                Clear finished
              </button>
            </Show>
          </div>
          <ul class="space-y-2">
            <For each={jobs()}>{(job) => <JobRow job={job} onReview={review} />}</For>
          </ul>
        </div>
      </Show>
    </div>
  );
}
