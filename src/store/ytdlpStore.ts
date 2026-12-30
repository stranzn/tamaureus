import { createEffect, createRoot, createSignal } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { setDownloadsWaiting } from "./downloadStatus";
import { loadSongs } from "./libraryStore";
import { loadPlaylists } from "./playlistStore";
import { cleanCredit, splitCredit } from "../utils/artists";
import type { AlbumMatch, Track } from "../types/library";
import type { SongFields } from "../components/modals/song-details";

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
  track_total: number | null;
  disc_number: number | null;
  release_year: number | null;
  upload_year: number | null;
  duration_ms: number;
  file_format: string;
  file_size: number;
  thumbnail_base64: string | null;
  thumbnail_mime: string | null;
}

// mirrors the Rust DownloadResult struct
export interface DownloadResult {
  id: number;
  duplicate: boolean;
  same: Track | null; // it isn't added yet: is it the same song as this one?
}

// mirrors the Rust OnSame enum
export type OnSame = "ask" | "keep_mine" | "add_both";

// mirrors the Rust PlaylistEntry struct
interface PlaylistEntry {
  url: string;
  title: string;
  artist: string;
  duration_ms: number | null;
  available: boolean; // false = private or deleted
  track_id: number | null; // the song in the library, if it was downloaded before
  thumbnail: string | null; // a link
  track_number: number | null; // only for an album
  needs_number: boolean; // it's in the library, on this album, but without a number
}

// ---- store ----

export type JobStatus =
  | "queued"
  | "downloading"
  | "ready" // downloaded, waiting for the user to review metadata
  | "adding" // being added to the library without a review
  | "done"
  | "duplicate"
  | "discarded"
  | "cancelled"
  | "error";

// same as AudioFormat in download_track.rs. The first one is the default
export const DOWNLOAD_FORMATS = [
  { value: "m4a", label: "M4A" },
  { value: "mp3", label: "MP3" },
  { value: "ogg", label: "OGG" },
] as const;
export type DownloadFormat = (typeof DOWNLOAD_FORMATS)[number]["value"];

export interface DownloadJob {
  id: string;
  url: string;
  format: DownloadFormat;
  status: JobStatus;
  stage: SongProgress["stage"];
  percent: number | null;
  track: ExtractedTrack | null;
  error: string | null;
  playlistUrl: string | null; // the playlist the link was opened from, to offer all of it
  sameSong: Track | null; // the one in the library with the same link or name
  downloadAnyway: boolean; // although it was downloaded before
  // only for a song of a playlist
  batchId: string | null;
  position: number; // in the playlist
  trackNumber: number | null; // if that's an album
  // from the playlist, until the song's own details are known
  title: string | null;
  artist: string;
  thumbnail: string | null;
  edits: Partial<SongFields> | null; // what the user changed
  issue: Issue | null; // why it can't be added without the user
  onSame: OnSame; // what to do when there's a song with the same name
  sameTitle: number[]; // the albums it could be part of, when only the user knows
}

// "Do this for all": which album the songs of a playlist with this album title are part of
interface AlbumAnswer {
  title: string;
  albumId: number | null; // null = none of the ones there were
  albums: number[]; // the ones there were
}

export type Issue =
  | "title" // it has none
  | "same" // there's a song with the same name, see sameSong: is it another version?
  | "album" // there's one with the same title by somebody else: is it the same?
  | "failed"; // adding it didn't work, see error

// a playlist whose songs are being picked
export interface Listing {
  id: string;
  url: string;
  format: DownloadFormat; // for its songs
  status: "loading" | "ready" | "error";
  error: string | null;
  title: string;
  thumbnail: string | null;
  truncated: boolean;
  entries: (PlaylistEntry & { picked: boolean })[];
  isAlbum: boolean;
  trackTotal: number | null; // only for an album
  createPlaylist: boolean;
  playlistName: string;
}

// the songs that were picked from a playlist. Downloaded ones wait, so they can be edited,
// until the user adds them
export interface Batch {
  id: string;
  title: string;
  thumbnail: string | null;
  adding: boolean; // "Add all" was pressed: songs that finish later are added right away
  blocked: boolean; // the site refuses more downloads for now, so the rest waits
  playlistName: string | null; // the playlist they go in, null = only the library
  playlistId: number | null; // once the first song is added
  playlistStart: number; // after the songs that were in it already
  owned: { trackId: number; position: number }[]; // already in the library, only for the playlist
  albumAnswers: AlbumAnswer[];
  // when it was the link of an album, and not somebody's playlist
  album?: { title: string; trackTotal: number | null } | null;
}

interface DownloaderState {
  dependencies: DependencyStatus | null;
  dependencyError: string | null;
  installing: ToolInstallProgress | null;
  installError: string | null;
  ytdlpUpdate: UpdateStatus | null;
  jobs: DownloadJob[];
  listings: Listing[];
  batches: Batch[];
  reviewingId: string | null; // the job that's open in the add-song window
  editingId: string | null; // the song of a playlist that's open in the edit panel
}

const MAX_PARALLEL_DOWNLOADS = 3;

const [state, setState] = createStore<DownloaderState>({
  dependencies: null,
  dependencyError: null,
  installing: null,
  installError: null,
  ytdlpUpdate: null,
  jobs: [],
  listings: [],
  batches: [],
  reviewingId: null,
  editingId: null,
});

const savedFormat = localStorage.getItem("download-format");
const [format, setFormatSignal] = createSignal<DownloadFormat>(
  (DOWNLOAD_FORMATS.find((f) => f.value === savedFormat) ?? DOWNLOAD_FORMATS[0]).value,
);
// for the links that are added from now on
function setFormat(value: DownloadFormat): void {
  setFormatSignal(value);
  localStorage.setItem("download-format", value);
}

const isReady = () => state.dependencies?.ready ?? false;

const findJob = (id: string) => state.jobs.find((j) => j.id === id);
const updateJob = (id: string, patch: Partial<DownloadJob>) =>
  setState("jobs", (job) => job.id === id, patch);

const findBatch = (id: string | null) => state.batches.find((b) => b.id === id);
const updateBatch = (id: string, patch: Partial<Batch>) =>
  setState("batches", (batch) => batch.id === id, patch);
const jobsOf = (batchId: string) =>
  state.jobs.filter((j) => j.batchId === batchId).sort((a, b) => a.position - b.position);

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

// what a link leads to. Asking yt-dlp would take a few seconds for every link, so this goes by
// what the links of the usual sites look like; anything else is a song
function readLink(link: string): { isPlaylist: boolean; playlistUrl: string | null } {
  const song = { isPlaylist: false, playlistUrl: null };
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return song;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  const path = url.pathname;

  if (host === "youtube.com" || host === "youtu.be") {
    if (/^\/(playlist|browse\/)/.test(path)) return { isPlaylist: true, playlistUrl: null };
    // RD: a mix without an end. WL and LL: watch later and likes, which only the user can see
    const list = url.searchParams.get("list");
    return list && !/^(RD|WL$|LL$)/.test(list)
      ? {
          isPlaylist: false,
          playlistUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`,
        }
      : song;
  }
  const isPlaylist =
    (host === "soundcloud.com" && /^\/[^/]+\/sets\/[^/]+/.test(path)) ||
    (host.endsWith("bandcamp.com") && path.startsWith("/album/"));
  return { isPlaylist, playlistUrl: null };
}

const newJob = (url: string): DownloadJob => ({
  id: crypto.randomUUID(),
  url,
  format: format(),
  status: "queued",
  stage: "starting",
  percent: null,
  track: null,
  error: null,
  playlistUrl: null,
  sameSong: null,
  downloadAnyway: false,
  batchId: null,
  position: 0,
  trackNumber: null,
  title: null,
  artist: "",
  thumbnail: null,
  edits: null,
  issue: null,
  onSame: "ask",
  sameTitle: [],
});

// queues the songs and looks up the playlists. Returns how many links there were
function enqueue(text: string): number {
  const urls = extractUrls(text);
  const newJobs: DownloadJob[] = [];
  for (const url of urls) {
    const { isPlaylist, playlistUrl } = readLink(url);
    if (isPlaylist) loadPlaylist(url);
    // not twice at once
    else if (![...newJobs, ...state.jobs].some((j) => j.url === url && !isFinished(j))) {
      newJobs.push({ ...newJob(url), playlistUrl });
    }
  }

  if (newJobs.length > 0) {
    // newest first: the first link is the oldest, so it's downloaded first
    setState("jobs", (jobs) => [...newJobs.reverse(), ...jobs]);
    pump();
  }
  return urls.length;
}

// ---- playlists ----

const updateListing = (id: string, patch: Partial<Listing>) =>
  setState("listings", (listing) => listing.id === id, patch);

async function loadPlaylist(url: string): Promise<void> {
  if (state.listings.some((l) => l.url === url && l.status !== "error")) return;

  const id = crypto.randomUUID();
  const listing: Listing = {
    id,
    url,
    format: format(),
    status: "loading",
    error: null,
    title: "",
    thumbnail: null,
    truncated: false,
    entries: [],
    isAlbum: false,
    trackTotal: null,
    createPlaylist: true,
    playlistName: "",
  };
  // replaces a failed attempt
  setState("listings", (all) => [listing, ...all.filter((l) => l.url !== url)]);

  try {
    const found = await invoke<{
      title: string;
      thumbnail: string | null;
      entries: PlaylistEntry[];
      truncated: boolean;
      is_album: boolean;
      track_total: number | null;
    }>("list_playlist", { url });
    updateListing(id, {
      status: "ready",
      title: found.title || "Playlist",
      thumbnail: found.thumbnail,
      playlistName: found.title,
      truncated: found.truncated,
      isAlbum: found.is_album,
      trackTotal: found.track_total,
      createPlaylist: !found.is_album, // it gets the page of the album already
      entries: found.entries.map((e) => ({ ...e, picked: e.available || isOwned(e) })),
    });
  } catch (err) {
    updateListing(id, { status: "error", error: String(err) });
  }
}

const closeListing = (id: string) =>
  setState("listings", (all) => all.filter((l) => l.id !== id));

// songs that are in the library already only matter for the playlist
const isOwned = (e: PlaylistEntry) => e.track_id !== null;

function pickEntry(listingId: string, index: number, picked: boolean): void {
  setState("listings", (l) => l.id === listingId, "entries", index, "picked", picked);
}

function pickAll(listingId: string, picked: boolean): void {
  setState(
    "listings",
    (l) => l.id === listingId,
    "entries",
    (e) => e.available || isOwned(e),
    "picked",
    picked,
  );
}

// the songs of the album that are in the library without a track number
const songsToNumber = (listing: Listing) => listing.entries.filter((e) => e.needs_number);

async function numberSongs(
  album: string,
  total: number | null,
  songs: { track_id: number; track_number: number }[],
): Promise<void> {
  if (songs.length === 0) return;
  try {
    if (await invoke<number>("number_album_songs", { album, total, songs })) refreshLibrary();
  } catch (err) {
    console.error("Saving the track numbers failed:", err);
  }
}

const playlistNameOf = (listing: Listing) => listing.playlistName.trim() || listing.title;

async function downloadListing(listingId: string): Promise<void> {
  const listing = state.listings.find((l) => l.id === listingId);
  if (!listing) return;

  const picked = listing.entries
    .map((entry, position) => ({ entry, position }))
    .filter(({ entry }) => entry.picked);
  const batchId = crypto.randomUUID();
  const newJobs = picked
    .filter(({ entry }) => !isOwned(entry) && entry.available)
    .map(({ entry, position }) => ({
      ...newJob(entry.url),
      format: listing.format,
      batchId,
      position,
      trackNumber: entry.track_number,
      title: entry.title,
      artist: entry.artist,
      thumbnail: entry.thumbnail,
    }));
  const batch: Batch = {
    id: batchId,
    title: listing.createPlaylist ? playlistNameOf(listing) : listing.title,
    thumbnail: listing.thumbnail,
    adding: false,
    blocked: false,
    playlistName: listing.createPlaylist ? playlistNameOf(listing) : null,
    playlistId: null,
    playlistStart: 0,
    owned: picked.flatMap(({ entry, position }) =>
      entry.track_id !== null ? [{ trackId: entry.track_id, position }] : [],
    ),
    albumAnswers: [],
    album: listing.isAlbum ? { title: listing.title, trackTotal: listing.trackTotal } : null,
  };
  const toNumber = songsToNumber(listing).map((e) => ({
    track_id: e.track_id!,
    track_number: e.track_number!,
  }));

  closeListing(listingId);
  setState("batches", (all) => [batch, ...all]);
  // newest first, like all jobs: the first song of the playlist is the oldest
  setState("jobs", (jobs) => [...newJobs.reverse(), ...jobs]);
  pump();
  serial(() => numberSongs(listing.title, listing.trackTotal, toNumber));
  // nothing to wait for
  if (newJobs.length === 0) {
    await serial(() => ensurePlaylist(batchId));
    refreshLibrary();
  }
}

// ---- adding songs to the library ----

// one at a time, so two songs of a new album don't both create it, and there's one playlist
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(task: () => Promise<T>): Promise<T | undefined> => {
  const result = chain.then(task).catch((err) => {
    console.error("Adding a download failed:", err);
    return undefined;
  });
  chain = result;
  return result;
};

// reloading the library is slow, so not after every one of many songs
let refreshTimer: number | undefined;
function refreshLibrary(): void {
  refreshTimer ??= window.setTimeout(() => {
    refreshTimer = undefined;
    loadSongs();
    loadPlaylists();
  }, 1500);
}

// Creates the playlist with the first song that's added, so none is left behind when all are
// discarded. The songs go after the ones in it if there's one with this name already
async function ensurePlaylist(batchId: string): Promise<number | null> {
  const batch = findBatch(batchId);
  if (!batch || batch.playlistName === null) return null;
  if (batch.playlistId !== null) return batch.playlistId;

  const { id: playlistId, next_position: playlistStart } = await invoke<{
    id: number;
    next_position: number;
  }>("find_or_create_playlist", { name: batch.playlistName });
  updateBatch(batchId, { playlistId, playlistStart });
  for (const { trackId, position } of batch.owned) {
    // it may have been removed from the library in the meantime
    await invoke("add_to_playlist", {
      playlistId,
      trackId,
      position: playlistStart + position,
    }).catch(console.error);
  }
  return playlistId;
}

async function putInPlaylist(job: DownloadJob, trackId: number): Promise<void> {
  if (!job.batchId) return;
  const playlistId = await ensurePlaylist(job.batchId);
  if (playlistId === null) return;
  const position = findBatch(job.batchId)!.playlistStart + job.position;
  await invoke("add_to_playlist", { playlistId, trackId, position });
}

// ---- the songs of a playlist, before they're added ----

const titleKey = (title: string) => title.trim().toLowerCase();

// what the user answered for all songs with this album title. undefined = nothing yet
function answerForAll(
  job: DownloadJob,
  title: string,
  sameTitle: number[],
): number | null | undefined {
  const answers = (findBatch(job.batchId)?.albumAnswers ?? []).filter(
    (a) => a.title === titleKey(title),
  );
  const picked = answers.find((a) => a.albumId !== null && sameTitle.includes(a.albumId));
  if (picked) return picked.albumId;
  const none = answers.find((a) => a.albumId === null);
  // a different album: once the first of these songs has made it, the others go there too
  return none && (sameTitle.find((id) => !none.albums.includes(id)) ?? null);
}

// with the user's changes
function songOf(job: DownloadJob): SongFields {
  const track = job.track;
  const song: SongFields = {
    title: track?.title ?? job.title ?? "",
    artist: track?.artist ?? job.artist,
    artists: track?.artists ?? [],
    album: track?.album ?? "",
    album_artist: track?.album_artist ?? null,
    album_artists: track?.album_artists ?? [],
    release_year: track?.release_year ?? null,
    ...job.edits,
  };
  if (song.album_id === undefined) song.album_id = answerForAll(job, song.album, job.sameTitle);
  return song;
}

const isEdited = (job: DownloadJob): boolean => {
  if (!job.edits) return false;
  const [before, after] = [songOf({ ...job, edits: null }), songOf(job)];
  return (
    job.edits.album_id !== undefined ||
    (["title", "artist", "album", "album_artist", "release_year"] as const).some(
      (k) => before[k] !== after[k],
    ) ||
    (!!job.edits.artists && job.edits.artists.join("\n") !== before.artists.join("\n"))
  );
};

interface Prepared {
  song: SongFields;
  sameSong: Track | null;
  sameTitle: number[];
}

// the song as it would be added, the one it could be the same as, and the albums it could be
// part of if that's unclear
async function prepare(job: DownloadJob): Promise<Prepared> {
  const song = songOf(job);
  if (!job.edits?.artists) {
    const found = await splitCredit(song.artist, song.artists);
    song.artist = cleanCredit(song.artist, song.artists, found);
    song.artists = found.map((a) => a.name);
  }
  const match = await invoke<AlbumMatch>("find_album_match", {
    title: song.album,
    artists: song.artists,
    albumArtist: song.album_artist,
    albumArtists: song.album_artists,
  });
  const sameTitle = match.status === "suggested" ? match.albums.map((a) => a.id) : [];
  song.album_id = job.edits?.album_id;
  if (song.album_id === undefined) song.album_id = answerForAll(job, song.album, sameTitle);
  const sameSong = await invoke<Track | null>("find_same_song", {
    title: song.title,
    artist: song.artist,
  });
  return { song, sameSong, sameTitle };
}

const issueOf = ({ song, sameSong, sameTitle }: Prepared, onSame: OnSame): Issue | null => {
  if (!song.title.trim()) return "title";
  if (sameSong && onSame === "ask") return "same";
  if (sameSong && onSame === "keep_mine") return null; // its album doesn't matter
  return sameTitle.length > 0 && song.album_id === undefined ? "album" : null;
};

// looks for a problem before the user adds the songs. delay: they may still be typing
const checks = new Map<string, number>();
function checkSong(id: string, delay = 0): void {
  clearTimeout(checks.get(id));
  const timer = window.setTimeout(async () => {
    try {
      const job = findJob(id);
      if (job?.status !== "ready") return;
      const prepared = await prepare(job);
      if (checks.get(id) !== timer) return; // changed again
      const now = findJob(id);
      if (now?.status === "ready") {
        const { sameSong, sameTitle } = prepared;
        updateJob(id, { issue: issueOf(prepared, now.onSame), sameSong, sameTitle });
      }
    } catch (err) {
      console.error("Checking a download failed:", err); // comes up again when it's added
    } finally {
      if (checks.get(id) === timer) {
        checks.delete(id);
        addIfWaiting(id);
      }
    }
  }, delay);
  checks.set(id, timer);
}

function editSong(id: string, changed: Partial<SongFields>): void {
  const job = findJob(id);
  if (job?.status !== "ready") return;
  updateJob(id, { edits: { ...job.edits, ...changed }, error: null });
  // the answer was about another name
  if (changed.title !== undefined || changed.artist !== undefined) updateJob(id, { onSame: "ask" });
  checkSong(id, 250);
}

// whether a song of a playlist is another version of the one in the library
function answerSame(id: string, onSame: OnSame): void {
  if (findJob(id)?.status !== "ready") return;
  updateJob(id, { onSame, issue: null });
  checkSong(id);
}

const sameSongs = (batchId: string) =>
  jobsOf(batchId).filter((j) => j.status === "ready" && j.issue === "same");

// the downloaded songs of the playlist that have the same question about their album
function sameAlbumSongs(job: DownloadJob): DownloadJob[] {
  const title = titleKey(songOf(job).album);
  return jobsOf(job.batchId!).filter(
    (j) =>
      j.status === "ready" && j.sameTitle.length > 0 && titleKey(songOf(j).album) === title,
  );
}

// Which of the albums with the same title a song is part of. forAll: also goes for the other
// songs of the playlist with this album title, and for the ones that are still downloading
function answerAlbum(id: string, albumId: number | null, albums: number[], forAll: boolean): void {
  const job = findJob(id);
  const batch = findBatch(job?.batchId ?? null);
  if (!job || !batch) return;
  const title = titleKey(songOf(job).album);
  const others = sameAlbumSongs(job).filter((j) => j.id !== id);

  // instead of an earlier answer to the same question
  const rest = batch.albumAnswers.filter(
    (a) => a.title !== title || (a.albumId !== null && !albums.includes(a.albumId)),
  );
  updateBatch(batch.id, {
    albumAnswers: forAll ? [...rest, { title, albumId, albums }] : rest,
  });
  editSong(id, { album_id: forAll ? undefined : albumId });
  others.forEach((j) => checkSong(j.id));
}

// Why the user is needed for this song. The songs of an album are all on the same one, so only
// one of them asks which that is
function issueToShow(job: DownloadJob): Issue | null {
  if (job.issue !== "album" || !findBatch(job.batchId)?.album) return job.issue;
  const title = titleKey(songOf(job).album);
  const asking = jobsOf(job.batchId!).filter(
    (j) => j.issue === "album" && titleKey(songOf(j).album) === title,
  );
  const first = asking.find((j) => j.id === state.editingId) ?? asking[0];
  return first.id === job.id ? "album" : null;
}

// The songs of an album go where its first one went, also when they're by somebody else
async function rememberAlbum(job: DownloadJob, title: string, trackId: number): Promise<void> {
  const batch = findBatch(job.batchId);
  if (!batch?.album || job.edits?.album_id !== undefined) return;
  const key = titleKey(title);
  if (batch.albumAnswers.some((a) => a.title === key && a.albumId !== null)) return;
  const { album_id: albumId } = await invoke<{ album_id: number | null }>("get_track_details", {
    trackId,
  });
  if (albumId === null) return;
  updateBatch(batch.id, {
    albumAnswers: [
      ...findBatch(batch.id)!.albumAnswers,
      { title: key, albumId, albums: [albumId] },
    ],
  });
}

function undoEdits(id: string): void {
  updateJob(id, { edits: null, error: null, onSame: "ask" });
  checkSong(id);
}

// opens a song in the edit panel, or closes it
function setEditing(id: string | null): void {
  const previous = state.editingId;
  if (previous === id) return;
  setState("editingId", id);
  // after the panel is gone, which saves what was still being typed
  if (previous) queueMicrotask(() => addIfWaiting(previous));
}

const editingJob = () => state.jobs.find((j) => j.id === state.editingId && j.status === "ready");

// "Add all" was pressed: adds the song, unless the user is needed or still editing it
function addIfWaiting(id: string): void {
  const job = findJob(id);
  if (job?.status !== "ready" || job.issue || checks.has(id) || state.editingId === id) return;
  if (findBatch(job.batchId)?.adding) serial(() => addWithoutReview(id));
}

async function addWithoutReview(id: string): Promise<void> {
  const job = findJob(id);
  if (job?.status !== "ready" || !job.track || state.editingId === id) return;

  updateJob(id, { status: "adding", error: null });
  try {
    const prepared = await prepare(job);
    const { song, sameSong, sameTitle } = prepared;
    // songs that were added in the meantime can have the same name, or have made a new album
    // with the same title
    const issue = issueOf(prepared, job.onSame);
    if (issue) {
      updateJob(id, { status: "ready", issue, sameSong, sameTitle });
      return;
    }

    const result = await invoke<DownloadResult>("confirm_track_import", {
      extracted: { ...job.track, ...song },
      onSame: job.onSame,
    });
    if (result.same) {
      updateJob(id, { status: "ready", issue: "same", sameSong: result.same });
      return;
    }
    updateJob(id, { status: result.duplicate ? "duplicate" : "done" });
    refreshLibrary();
    const album = findBatch(job.batchId)?.album;
    if (!result.duplicate) {
      await rememberAlbum(job, song.album, result.id).catch(console.error);
    } else if (album && job.trackNumber !== null) {
      const numbered = { track_id: result.id, track_number: job.trackNumber };
      await numberSongs(album.title, album.trackTotal, [numbered]);
    }
    // its artists are on the album now, which can answer the question for other songs
    jobsOf(job.batchId!)
      .filter((j) => j.issue === "album" && titleKey(songOf(j).album) === titleKey(song.album))
      .forEach((j) => checkSong(j.id, 300));
    await putInPlaylist(job, result.id);
  } catch (err) {
    // still "adding": the song itself couldn't be added
    if (findJob(id)?.status === "adding") {
      updateJob(id, { status: "ready", issue: "failed", error: String(err) });
    } else {
      console.error("Failed to add the song to the playlist:", err);
    }
  }
}

function addAll(batchId: string): void {
  setEditing(null);
  updateBatch(batchId, { adding: true });
  // like setEditing, after the panel is gone
  queueMicrotask(() => jobsOf(batchId).forEach((job) => addIfWaiting(job.id)));
}

// after a failed download, or when adding it failed
function tryAgain(id: string): void {
  const job = findJob(id);
  if (job?.status === "error") retry(id);
  else if (job?.issue === "failed") {
    updateJob(id, { issue: null, error: null });
    checkSong(id);
  }
}

// takes a song out of a playlist's downloads
function discardSong(id: string): void {
  const job = findJob(id);
  if (!job?.batchId || job.status === "adding") return;
  const { batchId } = job;
  if (state.editingId === id) setEditing(null);
  dropDownload(job);
  setState("jobs", (jobs) => jobs.filter((j) => j.id !== id));
  if (jobsOf(batchId).length === 0) removeBatch(batchId);
}

const setReviewing = (id: string | null) => setState("reviewingId", id);

// ---- running downloads ----

// starts queued jobs while there's room
function pump(): void {
  if (!isReady()) return;

  const running = state.jobs.filter((j) => j.status === "downloading").length;
  const queued = state.jobs
    .filter((j) => j.status === "queued" && !findBatch(j.batchId)?.blocked)
    .reverse() // oldest first
    .sort((a, b) => Number(!!a.batchId) - Number(!!b.batchId)); // a playlist can take long

  for (const job of queued.slice(0, Math.max(0, MAX_PARALLEL_DOWNLOADS - running))) {
    run(job.id, job.url, job.format);
  }
}

const discardFile = (filePath: string) =>
  invoke("discard_pending_download", { filePath }).catch((err) =>
    console.error("Discard error:", err),
  );

// the site refuses because of too many downloads, not because of this song
const BLOCKED = /not a bot|too many requests|HTTP Error 429/i;

async function run(id: string, url: string, format: DownloadFormat): Promise<void> {
  updateJob(id, { status: "downloading", stage: "starting", percent: null, error: null });

  // the picker did this for the songs of a playlist
  const before = findJob(id);
  if (before && !before.batchId && !before.downloadAnyway) {
    const sameSong = await invoke<Track | null>("find_downloaded_song", { url }).catch((err) => {
      console.error("Looking for the song in the library failed:", err);
      return null;
    });
    if (sameSong || !findJob(id)) {
      if (sameSong) updateJob(id, { status: "duplicate", sameSong });
      pump();
      return;
    }
  }

  try {
    const track = await invoke<ExtractedTrack>("download_song", { jobId: id, url, format });
    const job = findJob(id);
    if (!job) {
      // removed just when it finished
      discardFile(track.file_path);
      return;
    }
    const album = findBatch(job.batchId)?.album;
    if (album) {
      track.track_number ??= job.trackNumber;
      track.track_total = album.trackTotal;
      track.album ||= album.title;
    }
    updateJob(id, { status: "ready", track, percent: 100 });
    if (job.batchId) checkSong(id); // then adds it, if "Add all" was pressed
  } catch (err) {
    const message = String(err);
    const batchId = findJob(id)?.batchId;
    if (batchId && BLOCKED.test(message)) {
      // the rest of the playlist would fail too
      updateJob(id, { status: "queued", stage: "starting", percent: null });
      updateBatch(batchId, { blocked: true });
      return;
    }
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

function resumeBatch(batchId: string): void {
  updateBatch(batchId, { blocked: false });
  pump();
}

async function cancel(id: string): Promise<void> {
  const job = findJob(id);
  if (!job) return;

  if (job.status === "queued") {
    updateJob(id, { status: "cancelled" });
  } else if (job.status === "downloading") {
    await invoke("cancel_song_download", { jobId: id });
  }
}

function downloadAnyway(id: string): void {
  updateJob(id, { downloadAnyway: true, sameSong: null });
  retry(id);
}

function retry(id: string): void {
  updateJob(id, {
    status: "queued",
    stage: "starting",
    percent: null,
    error: null,
    track: null,
    issue: null,
  });
  pump();
}

// called by the review modal once confirm_track_import / discard_pending_download ran
function markImported(id: string, duplicate: boolean): void {
  updateJob(id, { status: duplicate ? "duplicate" : "done", error: null });
}

function markDiscarded(id: string): void {
  updateJob(id, { status: "discarded", track: null });
}

const FINISHED: JobStatus[] = ["done", "duplicate", "discarded", "cancelled", "error"];

function dismiss(id: string): void {
  setState("jobs", (jobs) => jobs.filter((j) => j.id !== id));
}

const isFinished = (job: DownloadJob) => FINISHED.includes(job.status);
const isBatchFinished = (batchId: string) => jobsOf(batchId).every(isFinished);

// what's left of a song that's taken off the list
function dropDownload(job: DownloadJob): void {
  if (job.status === "downloading") invoke("cancel_song_download", { jobId: job.id });
  if (job.status === "ready" && job.track) discardFile(job.track.file_path);
}

// stops what's left of a playlist. Songs that were added stay in the library
function removeBatch(batchId: string): void {
  const jobs = jobsOf(batchId);
  if (jobs.some((j) => j.id === state.editingId)) setEditing(null);
  jobs.forEach(dropDownload);
  setState("batches", (all) => all.filter((b) => b.id !== batchId));
  setState("jobs", (all) => all.filter((j) => j.batchId !== batchId));
}

// a playlist stays complete until all of it is finished
function clearFinished(): void {
  for (const { id } of [...state.batches]) if (isBatchFinished(id)) removeBatch(id);
  setState("jobs", (jobs) => jobs.filter((j) => j.batchId || !isFinished(j)));
}

// ---- the list, for after a restart ----

// not how far a download is, that changes all the time
const SAVED = [
  "id", "url", "format", "status", "error", "playlistUrl", "batchId", "position", "title", "artist",
  "trackNumber",
  "thumbnail", "edits", "issue", "sameTitle", "sameSong", "onSame", "downloadAnyway",
] as const satisfies (keyof DownloadJob)[];

const isUnfinished = (job: DownloadJob) =>
  isPending(job) || job.status === "ready" || job.status === "adding";

// a playlist is saved with all of its songs, so it looks the same afterwards
function listToSave(): { jobs: Partial<DownloadJob>[]; batches: Batch[] } {
  const batches = state.batches.filter((b) =>
    jobsOf(b.id).some((j) => isUnfinished(j) || j.status === "error"),
  );
  const ids = new Set(batches.map((b) => b.id));
  const jobs = state.jobs
    .filter((j) => (j.batchId ? ids.has(j.batchId) : isUnfinished(j)))
    .map((j) => ({
      ...Object.fromEntries(SAVED.map((key) => [key, j[key]])),
      // the cover is in the file
      track: j.track && { ...j.track, thumbnail_base64: null, thumbnail_mime: null },
    }));
  return { jobs, batches };
}

// one at a time, and only the latest
let listWaiting: string | null = null;
let saving = false;
async function saveList(list: string): Promise<void> {
  listWaiting = list;
  if (saving) return;
  saving = true;
  while (listWaiting !== null) {
    const next = listWaiting;
    listWaiting = null;
    await invoke("save_downloads", { list: next }).catch((err) =>
      console.error("Saving the list of downloads failed:", err),
    );
  }
  saving = false;
}

function watchList(): void {
  createRoot(() => {
    createEffect(() => {
      const list = listToSave();
      localStorage.setItem("unfinishedDownloads", String(list.jobs.length > 0));
      void saveList(JSON.stringify(list));
    });
  });
}

// Brings back the downloads from before the app was closed: the downloaded ones wait for the
// user again, and the others start again
async function restoreList(): Promise<void> {
  try {
    const { list, files } = await invoke<{
      list: string | null;
      files: {
        job_id: string;
        file_path: string;
        thumbnail_base64: string | null;
        thumbnail_mime: string | null;
      }[];
    }>("load_downloads");
    const saved: { jobs: DownloadJob[]; batches: Batch[] } = list
      ? JSON.parse(list)
      : { jobs: [], batches: [] };

    const jobs = saved.jobs.map((old): DownloadJob => {
      const job = { ...newJob(old.url), ...old };
      if (!isUnfinished(job)) return job;
      const file = files.find((f) => f.job_id === job.id);
      if (!job.track || !file) return { ...job, status: "queued", track: null, issue: null };
      const { job_id: _, ...details } = file;
      return { ...job, status: "ready", track: { ...job.track, ...details } };
    });
    // the user may have added new ones already
    setState("batches", (all) => [...all, ...saved.batches]);
    setState("jobs", (all) => [...all, ...jobs]);

    for (const job of jobs) {
      if (job.batchId && job.status === "ready" && job.issue !== "failed") checkSong(job.id);
    }
    pump();
    watchList();
  } catch (err) {
    // and doesn't save: that would replace the list
    console.error("Loading the list of downloads failed:", err);
  }
}

// ---- downloads that aren't finished ----

const isPending = (job: DownloadJob) => job.status === "queued" || job.status === "downloading";

// nothing more happens until the user does something
function isWaiting(): boolean {
  if (state.jobs.some((j) => !j.batchId && j.status === "ready")) return true;
  return state.batches.some((batch) => {
    const jobs = jobsOf(batch.id);
    if (!batch.blocked && jobs.some(isPending)) return false;
    return jobs.some((j) => isPending(j) || j.status === "ready" || j.status === "error");
  });
}

function watchUnfinished(): void {
  createRoot(() => {
    createEffect(() => setDownloadsWaiting(isWaiting()));

    // the app asks before it quits, see window.rs
    createEffect(() => {
      invoke("set_unfinished_downloads", { count: state.jobs.filter(isPending).length }).catch((e) =>
        console.error("Reporting unfinished downloads failed:", e),
      );
    });
  });
}

// ---- init ----

let initialized = false;

async function init(): Promise<void> {
  if (initialized) return;
  initialized = true;

  watchUnfinished();
  void restoreList();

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
  format,
  setFormat,
  isReady,
  missingTools,
  refreshDependencies,
  installTools,
  enqueue,
  cancel,
  retry,
  downloadAnyway,
  dismiss,
  clearFinished,
  markImported,
  markDiscarded,
  isFinished,
  // playlists
  loadPlaylist,
  updateListing,
  closeListing,
  pickEntry,
  pickAll,
  playlistNameOf,
  downloadListing,
  jobsOf,
  isBatchFinished,
  addAll,
  tryAgain,
  resumeBatch,
  removeBatch,
  setReviewing,
  // the songs of one
  songOf,
  isEdited,
  editSong,
  undoEdits,
  sameAlbumSongs,
  answerAlbum,
  issueToShow,
  songsToNumber,
  isAlbum: (job: DownloadJob) => !!findBatch(job.batchId)?.album,
  answerSame,
  sameSongs,
  discardSong,
  setEditing,
  editingJob,
  serial,
};
