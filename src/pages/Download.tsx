import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import { CaretDown } from "../components/icons";
import {
  DOWNLOAD_FORMATS,
  ytdlpStore,
  type DownloadFormat,
  type Listing,
  type ToolStatus,
} from "../store/ytdlpStore";
import { setSidePanel } from "../store/sidePanelStore";
import { musicUpload } from "../components/modals/music_upload";
import BatchCard from "../components/download/BatchCard";
import EditPanel from "../components/download/EditPanel";
import JobRow from "../components/download/JobRow";
import PlaylistPicker from "../components/download/PlaylistPicker";
import ProgressBar, { primaryButton, smallButton } from "../components/download/shared";

const TOOL_DESCRIPTIONS: Record<ToolStatus["tool"], string> = {
  ytdlp: "Fetches audio from YouTube, SoundCloud, Bandcamp and more",
  ffmpeg: "Converts downloads and adds the cover art",
  js: "Recommended: YouTube downloads may fail without it",
};

const formatBytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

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
    <section class="space-y-4">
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

export default function DownloadPage() {
  const [input, setInput] = createSignal("");
  const [inputError, setInputError] = createSignal<string | null>(null);

  const { Modal, openModal } = musicUpload();

  // not while it's still being checked, that would flash the setup
  const needsSetup = () => !!ytdlpStore.state.dependencies && !ytdlpStore.isReady();
  const jobs = () => ytdlpStore.state.jobs;
  // songs of a playlist are shown together, and never open the window by themselves
  const singles = () => jobs().filter((j) => !j.batchId);
  const batches = () => ytdlpStore.state.batches;
  // one window at a time, in the order the links were pasted
  const listing = (): Listing | undefined => ytdlpStore.state.listings.slice(-1)[0];
  const reviewingId = () => ytdlpStore.state.reviewingId;
  const editing = () => ytdlpStore.editingJob();

  // the songs of a playlist are edited next to it, and not in a window
  const panel = {
    render: () => <Show when={editing()}>{(job) => <EditPanel job={job()} />}</Show>,
  };
  const isEditing = createMemo(() => !!editing()); // the panel stays when the song changes
  createEffect(() => setSidePanel(isEditing() ? panel : null));
  onCleanup(() => {
    setSidePanel(null);
    ytdlpStore.setEditing(null);
    ytdlpStore.setReviewing(null);
  });

  const reviewing = createMemo(() => {
    const id = reviewingId();
    return id ? (jobs().find((j) => j.id === id && j.status === "ready") ?? null) : null;
  });
  const reviewCount = () => singles().filter((j) => j.status === "ready").length;
  const hasFinished = () =>
    singles().some((j) => ytdlpStore.isFinished(j)) ||
    batches().some((b) => ytdlpStore.isBatchFinished(b.id));

  const review = (id: string) => {
    ytdlpStore.setReviewing(id);
    openModal();
  };

  // open the review dialog automatically when a download finishes (one at a time),
  // but never re-open one the user deliberately closed
  const offered = new Set<string>();
  createEffect(
    on(
      [() => singles().filter((j) => j.status === "ready").map((j) => j.id), listing, editing],
      ([readyIds, listing, editing]) => {
        // not over another window, or while the user is typing
        if (reviewingId() || listing || editing) return;
        const next = [...readyIds].reverse().find((id) => !offered.has(id));
        if (next) {
          offered.add(next);
          review(next);
        }
      },
    ),
  );

  const closeReview = () => {
    ytdlpStore.setReviewing(null);
    // move on to the next finished download, if any
    const next = [...singles()]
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
    <main class="h-full px-6 pt-1 overflow-y-auto pb-32 [scrollbar-gutter:stable]">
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
            releaseYear={job().track!.release_year}
            uploadYear={job().track!.upload_year}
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
            onClosed={() => ytdlpStore.setReviewing(null)}
          />
        )}
      </Show>

      <Show when={listing()} keyed>
        {(listing) => <PlaylistPicker listing={listing} />}
      </Show>

      {/* @container: the edit panel next to the page can leave it little room. max-w: same as in
          Settings.tsx */}
      <div class="@container mx-auto max-w-4xl">
        {/* not shown, see Library.tsx */}
        <h1 class="sr-only">Download</h1>

        <Show when={ytdlpStore.state.dependencyError}>
          <p class="mb-6 text-sm text-danger wrap-anywhere">{ytdlpStore.state.dependencyError}</p>
        </Show>

        <Show when={!needsSetup()} fallback={<SetupPanel />}>
          <form onSubmit={handleSubmit} class="space-y-2">
            <label for="download-link" class="block text-base font-semibold text-ink">
              Link
            </label>
            <div class="flex gap-2">
              {/* one box with the link and its format, looks like the text fields (see text-field.ts) */}
              <div
                class="flex flex-1 min-w-0 h-10 rounded-lg bg-field border border-line hover:border-line-strong has-[input:focus]:border-accent transition-colors"
                classList={{ "opacity-50 pointer-events-none": !ytdlpStore.isReady() }}
              >
                <input
                  id="download-link"
                  type="text"
                  value={input()}
                  onInput={(e) => setInput(e.currentTarget.value)}
                  placeholder="Paste one or more links"
                  disabled={!ytdlpStore.isReady()}
                  class="flex-1 min-w-0 rounded-l-lg bg-transparent px-3 text-sm text-ink focus:outline-none"
                />
                <div class="relative my-2 shrink-0 border-l border-line px-1">
                  <select
                    aria-label="Format"
                    title="Format"
                    value={ytdlpStore.format()}
                    onChange={(e) => ytdlpStore.setFormat(e.currentTarget.value as DownloadFormat)}
                    disabled={!ytdlpStore.isReady()}
                    class="block appearance-none cursor-pointer h-full py-0 pl-2 pr-7 rounded-md bg-field text-sm text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-default"
                  >
                    <For each={DOWNLOAD_FORMATS}>
                      {(f) => <option value={f.value}>{f.label}</option>}
                    </For>
                  </select>
                  <div class="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2.5 text-ink-muted">
                    <CaretDown size={14} />
                  </div>
                </div>
              </div>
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
              Separate links with a space. From a playlist, you can pick the songs you want.
            </p>
          </form>
        </Show>

        <Show when={singles().length + batches().length > 0}>
          <section class="mt-10">
            <div class="flex items-center justify-between gap-4">
              <h2 class="text-base font-semibold text-ink">
                Downloads
                <Show when={reviewCount() > 0}>
                  <span class="ml-2 text-xs font-medium text-ink-muted">
                    {reviewCount()} to review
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
            <Show when={batches().length > 0}>
              <ul class="mt-3 space-y-3">
                <For each={batches()}>{(batch) => <BatchCard batch={batch} />}</For>
              </ul>
            </Show>
            <ul class="mt-1 divide-y divide-line">
              <For each={singles()}>{(job) => <JobRow job={job} onReview={review} />}</For>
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
