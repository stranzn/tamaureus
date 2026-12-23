import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import {
  CaretDown,
  WarningCircle,
  CircleNotch,
  DownloadSimple,
  ArrowCounterClockwise,
  X,
} from "../components/icons";
import {
  ytdlpStore,
  type DownloadJob,
  type ToolStatus,
} from "../store/ytdlpStore";
import { musicUpload } from "../components/modals/music_upload";
import ThumbCell from "../components/playlist/ThumbCell";

const TOOL_DESCRIPTIONS: Record<ToolStatus["tool"], string> = {
  ytdlp: "Fetches audio from YouTube, SoundCloud, Bandcamp and more",
  ffmpeg: "Converts downloads to MP3 and adds the cover art",
  js: "Recommended: YouTube downloads may fail without it",
};

const formatBytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

const primaryButton =
  "shrink-0 h-10 rounded-lg px-5 text-sm font-semibold bg-accent text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-40";
const smallButton =
  "shrink-0 h-8 rounded-lg px-3 text-xs font-semibold text-ink border border-line-strong transition-colors hover:bg-raised disabled:opacity-40";
const iconButton =
  "p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-raised transition-colors disabled:opacity-40";

// percent null: busy, but no idea how far along. The whole bar pulses then, as a part of it
// would look like real progress
function ProgressBar(props: { percent: number | null }) {
  return (
    <div class="w-full h-1 rounded-full overflow-hidden bg-line">
      <div
        class="h-full rounded-full origin-left bg-accent"
        classList={{
          "animate-pulse": props.percent === null,
          "transition-transform duration-300": props.percent !== null,
        }}
        style={{ transform: `scaleX(${(props.percent ?? 100) / 100})` }}
      />
    </div>
  );
}

function ToolRow(props: { tool: ToolStatus }) {
  const installing = () => {
    const p = ytdlpStore.state.installing;
    return p?.tool === props.tool.tool ? p : null;
  };
  const update = () => {
    const u = ytdlpStore.state.ytdlpUpdate;
    return props.tool.tool === "ytdlp" && u?.needs_update ? u : null;
  };
  const downloading = () => ytdlpStore.state.jobs.some((j) => j.status === "downloading");

  const statusText = () => {
    const t = props.tool;
    const u = update();
    if (u) return `${u.current_version ?? "Installed"} → ${u.latest_version}`;
    if (t.source === "managed") return t.version ? `Installed · ${t.version}` : "Installed";
    if (t.source === "system") return `Using system ${t.program ?? ""}`.trim();
    return "Not installed";
  };

  return (
    <li class="py-3 space-y-2">
      <div class="flex items-center justify-between gap-4 min-h-8">
        <div class="min-w-0">
          <p class="text-sm font-medium text-ink">{props.tool.label}</p>
          <p class="text-xs text-ink-muted">{TOOL_DESCRIPTIONS[props.tool.tool]}</p>
        </div>

        <div class="flex items-center gap-3 shrink-0">
          <span class="text-xs text-ink-muted tabular-nums" title={props.tool.path ?? undefined}>
            {statusText()}
          </span>

          <Show when={update()}>
            <button
              class={smallButton}
              disabled={!!ytdlpStore.state.installing || downloading()}
              title={downloading() ? "Wait until the downloads are finished" : undefined}
              onClick={() => ytdlpStore.installTools(["ytdlp"])}
            >
              Update
            </button>
          </Show>

          {/* during the first setup, one button installs everything */}
          <Show
            when={ytdlpStore.isReady() && props.tool.installable && props.tool.source !== "managed"}
          >
            <button
              class={smallButton}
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
        {(p) => (
          <div class="space-y-1">
            <ProgressBar
              percent={
                p().stage === "downloading" && p().total > 0
                  ? (p().downloaded / p().total) * 100
                  : null
              }
            />
            <p class="text-xs text-ink-muted tabular-nums">
              {p().stage === "installing"
                ? "Installing…"
                : p().total > 0
                  ? `Downloading ${formatBytes(p().downloaded)} of ${formatBytes(p().total)}`
                  : "Downloading…"}
            </p>
          </div>
        )}
      </Show>
    </li>
  );
}

const ToolList = () => (
  <ul class="divide-y divide-line">
    <For each={ytdlpStore.state.dependencies?.tools}>{(tool) => <ToolRow tool={tool} />}</For>
  </ul>
);

const InstallError = () => (
  <Show when={ytdlpStore.state.installError}>
    <p class="text-sm text-danger wrap-anywhere">{ytdlpStore.state.installError}</p>
  </Show>
);

// before the first download: what has to be installed
function SetupPanel() {
  return (
    <section class="mt-8 space-y-4">
      <div>
        <h2 class="text-base font-semibold text-ink">Set up downloads</h2>
        <p class="mt-1 text-sm text-ink-muted">
          Downloading needs a few helper programs. They're kept in this app's own folder and don't
          change anything else on your computer.
        </p>
      </div>
      <ToolList />
      <InstallError />
      <Show when={ytdlpStore.missingTools().length > 0}>
        <button
          class={primaryButton}
          disabled={!!ytdlpStore.state.installing}
          onClick={() => ytdlpStore.installTools()}
        >
          {ytdlpStore.state.installing ? "Installing…" : "Install"}
        </button>
      </Show>
    </section>
  );
}

// afterwards: closed, unless something needs attention
function Components() {
  const [expanded, setExpanded] = createSignal(false);
  const needsAttention = () =>
    !!ytdlpStore.state.installing ||
    !!ytdlpStore.state.installError ||
    !!ytdlpStore.state.ytdlpUpdate?.needs_update;
  const open = () => expanded() || needsAttention();

  return (
    <section class="mt-10">
      <Show
        when={!needsAttention()}
        fallback={<h2 class="text-sm font-semibold text-ink-muted">Helper programs</h2>}
      >
        <button
          class="flex items-center gap-1 rounded-md text-sm font-semibold text-ink-muted hover:text-ink transition-colors"
          aria-expanded={open()}
          onClick={() => setExpanded(!expanded())}
        >
          Helper programs
          <CaretDown size={12} class={`transition-transform ${open() ? "rotate-180" : ""}`} />
        </button>
      </Show>
      <Show when={open()}>
        <div class="mt-1">
          <ToolList />
          <InstallError />
        </div>
      </Show>
    </section>
  );
}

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

function statusColor(status: DownloadJob["status"]): string {
  switch (status) {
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

// what yt-dlp says is technical: explain the common ones. The original stays under "Details"
const ERROR_EXPLANATIONS: [RegExp, string][] = [
  [/private/i, "This video is private"],
  [/confirm your age|age.restricted/i, "This video is age-restricted, so it can't be downloaded"],
  [/not a bot|too many requests|HTTP Error 429/i, "The site is blocking downloads for now. Try again later"],
  [/in your country|geo.?restrict/i, "This isn't available in your country"],
  [/unsupported url|is not a valid url/i, "This link isn't supported"],
  [
    /getaddrinfo|name resolution|failed to resolve|timed out|connection (refused|reset|aborted)|network is unreachable/i,
    "Couldn't reach the site. Check your internet connection",
  ],
  [/HTTP Error 403/i, "The site refused the download"],
  [/unavailable|HTTP Error 404|been removed/i, "This isn't available anymore"],
];
const explainError = (error: string) =>
  ERROR_EXPLANATIONS.find(([pattern]) => pattern.test(error))?.[1] ??
  "Something went wrong with this download";

function JobRow(props: { job: DownloadJob; onReview: (id: string) => void }) {
  const job = () => props.job;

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
              thumbnail_base64={track().thumbnail_base64}
              thumbnail_mime={track().thumbnail_mime}
              title={track().title}
            />
          )}
        </Show>

        <div class="min-w-0 flex-1" title={job().url}>
          <p class="text-sm font-medium text-ink truncate">{job().track?.title || job().url}</p>
          <Show when={job().track}>
            {(track) => (
              <p class="text-xs text-ink-muted truncate">{track().artist || "Unknown Artist"}</p>
            )}
          </Show>
          <Show when={job().status === "error"}>
            <p class="text-xs text-ink-muted">{explainError(job().error ?? "")}</p>
          </Show>
        </div>

        <span class={`text-xs font-medium shrink-0 tabular-nums ${statusColor(job().status)}`}>
          {statusLabel(job())}
        </span>

        <div class="flex items-center gap-1 shrink-0">
          <Show when={job().status === "ready"}>
            <button class={smallButton} onClick={() => props.onReview(job().id)}>
              Review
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

export default function DownloadPage() {
  const [input, setInput] = createSignal("");
  const [inputError, setInputError] = createSignal<string | null>(null);
  const [reviewingId, setReviewingId] = createSignal<string | null>(null);

  const { Modal, openModal } = musicUpload();

  // not while it's still being checked, that would flash the setup
  const needsSetup = () => !!ytdlpStore.state.dependencies && !ytdlpStore.isReady();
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
    <main class="h-full px-6 py-5 overflow-y-auto pb-32">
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

      <h1 class="text-2xl font-bold text-ink">Download</h1>

      <div class="max-w-2xl">
        <Show when={ytdlpStore.state.dependencyError}>
          <p class="mt-4 text-sm text-danger wrap-anywhere">{ytdlpStore.state.dependencyError}</p>
        </Show>

        <Show when={!needsSetup()} fallback={<SetupPanel />}>
          <form onSubmit={handleSubmit} class="mt-8 space-y-2">
            <label for="download-link" class="block text-base font-semibold text-ink">
              Link
            </label>
            <div class="flex gap-2">
              <input
                id="download-link"
                type="text"
                value={input()}
                onInput={(e) => setInput(e.currentTarget.value)}
                placeholder="Paste one or more links"
                disabled={!ytdlpStore.isReady()}
                class="flex-1 min-w-0 h-10 rounded-lg bg-field border border-line-strong px-3 text-sm text-ink focus:border-accent focus:outline-none transition-colors disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!ytdlpStore.isReady() || !input().trim()}
                class={primaryButton}
              >
                Download
              </button>
            </div>
            <Show when={inputError()}>
              <p class="text-sm text-danger">{inputError()}</p>
            </Show>
            <p class="text-xs text-ink-muted">
              Separate links with a space. From a playlist, only the first song is downloaded.
            </p>
          </form>
        </Show>

        <Show when={jobs().length > 0}>
          <section class="mt-10">
            <div class="flex items-center justify-between gap-4">
              <h2 class="text-base font-semibold text-ink">
                Downloads
                <Show when={readyCount() > 0}>
                  <span class="ml-2 text-xs font-medium text-ink-muted">
                    {readyCount()} to review
                  </span>
                </Show>
              </h2>
              <Show when={hasFinished()}>
                <button
                  class="text-xs font-medium text-accent hover:text-accent-hover transition-colors"
                  onClick={() => ytdlpStore.clearFinished()}
                >
                  Clear finished
                </button>
              </Show>
            </div>
            <ul class="mt-1 divide-y divide-line">
              <For each={jobs()}>{(job) => <JobRow job={job} onReview={review} />}</For>
            </ul>
          </section>
        </Show>

        <Show when={ytdlpStore.isReady()}>
          <Components />
        </Show>
      </div>
    </main>
  );
}
