import { createEffect, createSignal, on, Show } from "solid-js";
import { Queue, ListPlus, PencilSimple } from "../components/icons";
import ContextMenu from "../components/context-menu";
import PlaylistGrid from "../components/library/PlaylistGrid";
import AlbumGrid from "../components/library/AlbumGrid";
import TrackList from "../components/library/TrackList";
import { useLibrary } from "../types/useLibrary";
import { songsLoaded } from "../store/libraryStore";
import { searchStore } from "../store/searchStore";

const MAX_SONGS = 8; // until "Show all", so the albums and playlists below aren't buried

// everything that matches the search bar in the title bar
export default function Search() {
  const { query, hasQuery, foundTracks, foundAlbums, foundPlaylists, nothingFound } = searchStore;
  const {
    currentPath, isPlaying,
    contextMenu, setContextMenu,
    playlistContextMenu, setPlaylistContextMenu,
    handleContextMenu, handlePlaylistContextMenu,
    handleDelete, handleDeletePlaylist, playlistActions,
    handleTrackClick, playTrackNext, addTrackToQueue, editTrack,
    navigate,
  } = useLibrary(foundTracks);

  const [showAll, setShowAll] = createSignal(false);
  createEffect(on(query, () => setShowAll(false), { defer: true }));

  const shownTracks = () => (showAll() ? foundTracks() : foundTracks().slice(0, MAX_SONGS));

  return (
    <main class="h-full flex flex-col px-6 py-5 overflow-y-auto pb-32">
      <h1 class="text-ink text-2xl font-bold wrap-anywhere">
        {hasQuery() ? `Results for “${query().trim()}”` : "Search"}
      </h1>

      <Show when={!hasQuery()}>
        <p class="mt-5 text-sm text-ink-muted">
          Type in the search bar to find songs, albums and playlists.
        </p>
      </Show>

      <Show when={hasQuery() && nothingFound()}>
        <p class="mt-5 text-sm text-ink-muted">
          {songsLoaded() ? "Nothing matches your search" : "Loading…"}
        </p>
      </Show>

      <Show when={foundTracks().length > 0}>
        <div class="flex items-center justify-between mt-8 mb-3">
          <p class="text-base font-semibold text-ink">Songs</p>
          <Show when={foundTracks().length > MAX_SONGS}>
            <button
              onClick={() => setShowAll(!showAll())}
              class="text-xs font-medium text-accent hover:text-accent-hover transition-colors"
            >
              {showAll() ? "Show less" : `Show all ${foundTracks().length}`}
            </button>
          </Show>
        </div>
        <TrackList
          tracks={shownTracks()}
          currentPath={currentPath}
          isPlaying={isPlaying}
          onTrackClick={handleTrackClick}
          onContextMenu={handleContextMenu}
        />
      </Show>

      <Show when={foundAlbums().length > 0}>
        <p class="mt-10 mb-3 text-base font-semibold text-ink">Albums</p>
        <AlbumGrid albums={foundAlbums()} onNavigate={(id) => navigate(`/album/${id}`)} />
      </Show>

      <Show when={foundPlaylists().length > 0}>
        <p class="mt-10 mb-3 text-base font-semibold text-ink">Playlists</p>
        <PlaylistGrid
          playlists={foundPlaylists()}
          onNavigate={(id) => navigate(`/playlist/${id}`)}
          onContextMenu={handlePlaylistContextMenu}
        />
      </Show>

      <ContextMenu
        show={contextMenu().show}
        x={contextMenu().x}
        y={contextMenu().y}
        title={contextMenu().track?.title}
        actions={[
          { label: "Play next", icon: Queue, onClick: playTrackNext },
          { label: "Add to queue", icon: ListPlus, onClick: addTrackToQueue },
          { label: "Edit metadata", icon: PencilSimple, onClick: editTrack },
        ]}
        onClose={() => setContextMenu({ ...contextMenu(), show: false })}
        onDelete={handleDelete}
      />

      <ContextMenu
        show={playlistContextMenu().show}
        x={playlistContextMenu().x}
        y={playlistContextMenu().y}
        title={playlistContextMenu().playlist?.name}
        deleteLabel="Delete playlist"
        actions={playlistActions()}
        onClose={() => setPlaylistContextMenu({ ...playlistContextMenu(), show: false })}
        onDelete={handleDeletePlaylist}
      />
    </main>
  );
}
