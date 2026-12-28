import { useNavigate, useParams } from "@solidjs/router";
import { createMemo, createResource, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, PauseFill, PlayFill, Shuffle } from "../components/icons";
import AlbumCover from "../components/album/AlbumCover";
import ArtBackdrop from "../components/art-backdrop";
import PlaylistTrackList from "../components/playlist/PlaylistTrackList";
import { createSongMenu } from "../components/song-menu";
import { playerStore } from "../store/playerStore";
import { queueStore } from "../store/queueStore";
import type { Album as AlbumInfo } from "../types/library";
import { coverUrl } from "../utils/image";

// Like a playlist, but read-only: which songs are on an album is decided by the songs
export default function Album() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { currentPath, isPlaying, togglePlay } = playerStore;

  const [data, { refetch }] = createResource(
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

  const { openMenu, SongMenu } = createSongMenu((edited) => {
    // the last song left for another album, so there's nothing here anymore: go along
    if (tracks().length === 1 && edited.album_id !== Number(params.id)) {
      navigate(edited.album_id === null ? "/" : `/album/${edited.album_id}`, { replace: true });
    } else {
      refetch();
    }
  });

  const coverSrc = () => coverUrl(data()?.album.cover);

  const totalDuration = createMemo(() => {
    const ms = tracks().reduce((sum, t) => sum + (t.duration_ms ?? 0), 0);
    const mins = Math.floor(ms / 60000);
    const secs = Math.floor((ms % 60000) / 1000);
    return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
  });

  const source = () => `album:${Number(params.id)}` as const;

  const playFrom = (index: number, shuffle?: boolean) =>
    queueStore.playTracks(
      tracks().map((t) => t.id),
      index,
      { shuffle, source: source() },
    );

  // the current song, if it's one of this album's and was played from here
  const playingPath = createMemo(() =>
    queueStore.isPlayingFrom(source()) && tracks().some((t) => t.file_path === currentPath())
      ? currentPath()
      : null,
  );

  // the whole album becomes the queue, starting at the clicked song
  const handleTrackClick = (track: any) =>
    playingPath() === track.file_path
      ? togglePlay()
      : playFrom(Math.max(0, tracks().indexOf(track)));

  const isAlbumPlaying = () => !!playingPath() && isPlaying();

  const handlePlay = () => (playingPath() ? togglePlay() : playFrom(0));

  const handleShuffle = () => playFrom(Math.floor(Math.random() * tracks().length), true);

  return (
    <main class="h-full flex flex-col overflow-hidden">
      <ArtBackdrop
        src={coverSrc()}
        class="inset-x-0 top-0 h-84 mask-[linear-gradient(to_bottom,black_35%,transparent)]"
      />

      <div class="relative px-6 pt-5 pb-6 shrink-0">
        <button
          onClick={() => navigate(-1)}
          class="flex items-center gap-1.5 mb-6 text-xs text-ink/80
            hover:text-ink transition-colors"
        >
          <ArrowLeft size={16} />
          Back
        </button>

        <Show
          when={data()}
          fallback={
            <p class="text-sm text-ink/80">
              {data.loading ? "Loading…" : "This album no longer exists"}
            </p>
          }
        >
          {(loaded) => (
            <div class="flex items-end gap-7">
              <AlbumCover
                album={loaded().album}
                class="w-44 h-44 rounded-lg shrink-0 shadow-cover"
              />

              <div class="flex-1 min-w-0 pb-1">
                <p class="text-sm font-semibold text-ink/80 mb-3">
                  Album
                </p>
                <h1 class="text-3xl font-bold leading-tight text-ink mb-2 line-clamp-2 wrap-anywhere">
                  {loaded().album.title}
                </h1>
                <p class="text-sm text-ink/80 mb-4 truncate">
                  {loaded().album.artist_name || "Unknown Artist"}
                </p>

                <div class="flex flex-wrap items-center gap-3">
                  <button
                    onClick={handlePlay}
                    class="flex items-center justify-center gap-2 h-10 min-w-28 px-5 rounded-lg
                      bg-accent text-on-accent font-semibold text-sm
                      hover:bg-accent-hover transition-colors"
                  >
                    <Show when={isAlbumPlaying()} fallback={<PlayFill size={16} />}>
                      <PauseFill size={16} />
                    </Show>
                    {isAlbumPlaying() ? "Pause" : "Play"}
                  </button>
                  <button
                    onClick={handleShuffle}
                    class="flex items-center gap-2 h-10 px-5 rounded-lg text-sm font-semibold
                      text-ink/80 border border-ink/25
                      hover:border-ink/50 hover:text-ink
                      transition-colors"
                  >
                    <Shuffle size={16} />
                    Shuffle
                  </button>
                  <p class="text-xs text-ink/80 whitespace-nowrap">
                    {tracks().length} {tracks().length === 1 ? "song" : "songs"} · {totalDuration()}
                  </p>
                </div>
              </div>
            </div>
          )}
        </Show>
      </div>

      <div class="h-px bg-line mx-6 shrink-0" />

      <Show when={data()}>
        <PlaylistTrackList
          tracks={tracks()}
          isEditing={false}
          currentPath={playingPath()}
          isPlaying={isPlaying()}
          onPlay={handleTrackClick}
          onContextMenu={openMenu}
        />
      </Show>
      <SongMenu />
    </main>
  );
}
