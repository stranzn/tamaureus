import { createStore, produce } from "solid-js/store";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// ---- types mirrored from the Rust side ----

export type ToolId = "ytdlp" | "ffmpeg" | "js";

export interface ToolStatus {
  tool: ToolId;
  label: string;
  required: boolean;
  source: "managed" | "system" | null;
  program: string | null;
  path: string | null;
  version: string | null;
  installable: boolean;
}

export interface DependencyStatus {
  tools: ToolStatus[];
  ready: boolean;
}

interface ToolInstallProgress {
  tool: ToolId;
  stage: "downloading" | "installing";
  downloaded: number;
  total: number;
}

interface UpdateStatus {
  current_version: string | null;
  latest_version: string;
  needs_update: boolean;
}

interface SongProgress {
  job_id: string;
  stage: "starting" | "downloading" | "processing";
  percent: number | null;
}

// mirrors the Rust ExtractedTrack struct — the un-confirmed, editable staging shape
export interface ExtractedTrack {
  file_path: string;
  title: string;
  artist: string;
  artists: string[];
  album: string;
  album_artist: string | null;
  album_artists: string[];
  track_number: number | null;
  disc_number: number | null;
  duration_ms: number;
  file_format: string;
  file_size: number;
  thumbnail_base64: string | null;
  thumbnail_mime: string | null;
}

// ---- store ----

export type JobStatus =
  | "queued"
  | "downloading"
  | "ready" // downloaded, waiting for the user to review metadata
  | "done"
  | "duplicate"
  | "discarded"
  | "cancelled"
  | "error";

export interface DownloadJob {
  id: string;
  url: string;
  status: JobStatus;
  stage: SongProgress["stage"];
  percent: number | null;
  track: ExtractedTrack | null;
  error: string | null;
}

interface DownloaderState {
  dependencies: DependencyStatus | null;
  dependencyError: string | null;
  installing: ToolInstallProgress | null;
  installError: string | null;
  ytdlpUpdate: UpdateStatus | null;
  jobs: DownloadJob[];
}

const MAX_PARALLEL_DOWNLOADS = 3;

const [state, setState] = createStore<DownloaderState>({
  dependencies: null,
  dependencyError: null,
  installing: null,
  installError: null,
  ytdlpUpdate: null,
  jobs: [],
});

const isReady = () => state.dependencies?.ready ?? false;

const updateJob = (id: string, patch: Partial<DownloadJob>) =>
  setState("jobs", (job) => job.id === id, patch);

// ---- dependencies ----

async function refreshDependencies(): Promise<void> {
  try {
    const deps = await invoke<DependencyStatus>("get_download_dependencies");
    setState({ dependencies: deps, dependencyError: null });
    pump();
  } catch (err) {
    setState({ dependencyError: String(err) });
  }
}

// the tools "install everything that's missing" should fetch: required ones that aren't
// available at all, plus a js runtime if there's none (YouTube needs one)
function missingTools(): ToolId[] {
  return (state.dependencies?.tools ?? [])
    .filter((t) => t.source === null && t.installable)
    .map((t) => t.tool);
}

async function installTools(tools: ToolId[] = missingTools()): Promise<void> {
  if (state.installing) return;
  setState({ installError: null });

  for (const tool of tools) {
    setState("installing", { tool, stage: "downloading", downloaded: 0, total: 0 });
    try {
      await invoke("install_download_tool", { tool });
    } catch (err) {
      const label = state.dependencies?.tools.find((t) => t.tool === tool)?.label ?? tool;
      setState({ installError: `${label}: ${String(err)}` });
      break;
    } finally {
      setState("installing", null);
    }
  }

  await refreshDependencies();
  if (tools.includes("ytdlp")) {
    setState("ytdlpUpdate", null);
    checkForUpdate(true);
  }
}

let updateChecked = false;

// once per session; failing (offline, rate limited) must never block downloading
async function checkForUpdate(force = false): Promise<void> {
  if (updateChecked && !force) return;
  updateChecked = true;

  const ytdlp = state.dependencies?.tools.find((t) => t.tool === "ytdlp");
  if (ytdlp?.source !== "managed") return;

  try {
    const update = await invoke<UpdateStatus>("check_ytdlp_update");
    setState("ytdlpUpdate", update);
  } catch (err) {
    console.warn("yt-dlp update check failed:", err);
  }
}

// ---- downloads ----

function extractUrls(text: string): string[] {
  return text
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));
}

// returns how many links were queued
function enqueue(text: string): number {
  const urls = extractUrls(text);
  if (urls.length === 0) return 0;

  const newJobs: DownloadJob[] = urls.map((url) => ({
    id: crypto.randomUUID(),
    url,
    status: "queued",
    stage: "starting",
    percent: null,
    track: null,
    error: null,
  }));

  setState("jobs", (jobs) => [...newJobs, ...jobs]);
  pump();
  return urls.length;
}

// starts queued jobs while there's room
function pump(): void {
  if (!isReady()) return;

  const running = state.jobs.filter((j) => j.status === "downloading").length;
  const queued = state.jobs.filter((j) => j.status === "queued").reverse(); // oldest first

  for (const job of queued.slice(0, Math.max(0, MAX_PARALLEL_DOWNLOADS - running))) {
    run(job.id, job.url);
  }
}

async function run(id: string, url: string): Promise<void> {
  updateJob(id, { status: "downloading", stage: "starting", percent: null, error: null });

  try {
    const track = await invoke<ExtractedTrack>("download_song", { jobId: id, url });
    updateJob(id, { status: "ready", track, percent: 100 });
  } catch (err) {
    const message = String(err);
    updateJob(
      id,
      message === "cancelled"
        ? { status: "cancelled", error: null }
        : { status: "error", error: message },
    );
  } finally {
    pump();
  }
}

async function cancel(id: string): Promise<void> {
  const job = state.jobs.find((j) => j.id === id);
  if (!job) return;

  if (job.status === "queued") {
    updateJob(id, { status: "cancelled" });
  } else if (job.status === "downloading") {
    await invoke("cancel_song_download", { jobId: id });
  }
}

function retry(id: string): void {
  updateJob(id, { status: "queued", stage: "starting", percent: null, error: null, track: null });
  pump();
}

// called by the review modal once confirm_track_import / discard_pending_download ran
function markImported(id: string, duplicate: boolean): void {
  updateJob(id, { status: duplicate ? "duplicate" : "done" });
}

function markDiscarded(id: string): void {
  updateJob(id, { status: "discarded", track: null });
}

const FINISHED: JobStatus[] = ["done", "duplicate", "discarded", "cancelled", "error"];

function dismiss(id: string): void {
  setState("jobs", (jobs) => jobs.filter((j) => j.id !== id));
}

function clearFinished(): void {
  setState("jobs", (jobs) => jobs.filter((j) => !FINISHED.includes(j.status)));
}

// ---- init ----

let initialized = false;

async function init(): Promise<void> {
  if (initialized) return;
  initialized = true;

  listen<ToolInstallProgress>("tool-install-progress", (event) => {
    if (state.installing) setState("installing", event.payload);
  });

  listen<SongProgress>("song-download-progress", (event) => {
    const { job_id, stage, percent } = event.payload;
    setState(
      "jobs",
      (job) => job.id === job_id,
      produce((job) => {
        job.stage = stage;
        if (percent !== null) job.percent = percent;
      }),
    );
  });

  await refreshDependencies();
  checkForUpdate();
}

init();

export const ytdlpStore = {
  state,
  isReady,
  missingTools,
  refreshDependencies,
  installTools,
  enqueue,
  cancel,
  retry,
  dismiss,
  clearFinished,
  markImported,
  markDiscarded,
  isFinished: (job: DownloadJob) => FINISHED.includes(job.status),
};
