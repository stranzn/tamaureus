import { useNavigate, useParams } from "@solidjs/router";
import { createMemo, createResource, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, Play, Shuffle } from "lucide-solid";
import AlbumCover from "../components/album/AlbumCover";
import PlaylistTrackList from "../components/playlist/PlaylistTrackList";
import { playerStore } from "../store/playerStore";
import { queueStore } from "../store/queueStore";
import type { Album as AlbumInfo } from "../types/library";

// Like a playlist, but read-only: which songs are on an album is decided by the songs
export default function Album() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { currentPath, isPlaying, togglePlay } = playerStore;

  const [data] = createResource(
    () => Number(params.id),
    async (id) => {
      try {
        const [album, tracks] = await Promise.all([
          invoke<AlbumInfo>("get_album", { id }),
          invoke<any[]>("get_album_tracks", { albumId: id }),
        ]);
        return { album, tracks };
      } catch (err) {
        console.error("Failed to load album:", err);
        return null;
      }
    },
  );

  const tracks = () => data()?.tracks ?? [];

  const totalDuration = createMemo(() => {
    const ms = tracks().reduce((sum, t) => sum + (t.duration_ms ?? 0), 0);
    const mins = Math.floor(ms / 60000);
    const secs = Math.floor((ms % 60000) / 1000);
    return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
  });

  const playFrom = (index: number, shuffle?: boolean) =>
    queueStore.playTracks(
      tracks().map((t) => t.id),
      index,
      shuffle,
    );

  // the whole album becomes the queue, starting at the clicked song
  const handleTrackClick = (track: any) =>
    currentPath() === track.file_path
      ? togglePlay()
      : playFrom(Math.max(0, tracks().indexOf(track)));

  const handlePlay = () =>
    tracks().some((t) => t.file_path === currentPath()) ? togglePlay() : playFrom(0);

  const handleShuffle = () => playFrom(Math.floor(Math.random() * tracks().length), true);

  return (
    <main class="h-full flex flex-col overflow-hidden">
      <div class="px-6 pt-5 pb-6 shrink-0">
        <button
          onClick={() => navigate("/")}
          class="flex items-center gap-1.5 mb-6 text-xs text-[var(--color-secondary)]
            hover:text-[var(--color-content)] transition-colors"
        >
          <ArrowLeft size={14} />
          Back to Library
        </button>

        <Show
          when={data()}
          fallback={
            <p class="text-sm text-[var(--color-secondary)]">
              {data.loading ? "Loading…" : "This album no longer exists."}
            </p>
          }
        >
          {(loaded) => (
            <div class="flex items-end gap-7">
              <AlbumCover
                album={loaded().album}
                class="w-44 h-44 rounded-xl shrink-0 shadow-2xl"
              />

              <div class="flex-1 min-w-0 pb-1">
                <p class="text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--color-secondary)] mb-3">
                  Album
                </p>
                <h1 class="text-[2rem] font-bold leading-tight text-[var(--color-content)] mb-2 line-clamp-2 wrap-anywhere">
                  {loaded().album.title}
                </h1>
                <p class="text-sm text-[var(--color-secondary)] mb-4 truncate">
                  {loaded().album.artist_name || "Unknown Artist"}
                </p>

                <div class="flex items-center gap-3">
                  <button
                    onClick={handlePlay}
                    class="flex items-center gap-2 px-6 py-2.5 rounded-full
                      bg-[var(--color-tertiary)] text-white font-semibold text-sm
                      hover:opacity-90 active:scale-95 transition-all"
                  >
                    <Play size={16} fill="currentColor" />
                    Play
                  </button>
                  <button
                    onClick={handleShuffle}
                    class="flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold
                      text-[var(--color-secondary)] border border-[var(--color-muted)]
                      hover:border-[var(--color-content)]/25 hover:text-[var(--color-content)]
                      active:scale-95 transition-all"
                  >
                    <Shuffle size={16} />
                    Shuffle
                  </button>
                  <p class="text-xs text-[var(--color-secondary)]">
                    {tracks().length} {tracks().length === 1 ? "song" : "songs"} · {totalDuration()}
                  </p>
                </div>
              </div>
            </div>
          )}
        </Show>
      </div>

      <div class="h-px bg-white/5 mx-6 shrink-0" />

      <Show when={data()}>
        <PlaylistTrackList
          tracks={tracks()}
          isEditing={false}
          currentPath={currentPath()}
          isPlaying={isPlaying()}
          onPlay={handleTrackClick}
        />
      </Show>
    </main>
  );
}
