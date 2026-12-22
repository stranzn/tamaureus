import { Show } from "solid-js";
import {
  MagnifyingGlass,
  Plus,
  SquaresFour,
  ListBullets,
  Queue,
  ListPlus,
  PushPin,
  PushPinSlash,
} from "../components/icons";
import ContextMenu from "../components/context-menu";
import PlaylistGrid from "../components/library/PlaylistGrid";
import AlbumGrid from "../components/library/AlbumGrid";
import TrackGrid from "../components/library/TrackGrid";
import TrackList from "../components/library/TrackList";
import { useLibrary } from "../types/useLibrary";
import { setPlaylistPinned } from "../store/playlistStore";

export default function Library() {
  const {
    playlists, albums, refreshSongs, filteredTracks,
    searchQuery, setSearchQuery,
    viewMode, setViewMode,
    currentPath, isPlaying,
    contextMenu, setContextMenu,
    playlistContextMenu, setPlaylistContextMenu,
    handleContextMenu, handlePlaylistContextMenu,
    handleDelete, handleDeletePlaylist,
    handleTrackClick, playTrackNext, addTrackToQueue, selectAudioFiles, createPlaylist,
    Modal, currentUploadPath, meta,
    navigate,
  } = useLibrary();

  const pinAction = () => {
    const playlist = playlistContextMenu().playlist;
    if (!playlist) return [];
    return playlist.pin_position === null
      ? [{ label: "Pin to sidebar", icon: PushPin, onClick: () => setPlaylistPinned(playlist.id, true) }]
      : [{ label: "Unpin", icon: PushPinSlash, onClick: () => setPlaylistPinned(playlist.id, false) }];
  };

  // Segmented control button class — active state lifts to card bg, inactive is muted
  const toggleBtnClass = (mode: "grid" | "list") =>
    `flex items-center justify-center w-5 h-5 rounded transition-all duration-150 ${
      viewMode() === mode
        ? "bg-panel text-ink shadow-sm"
        : "text-ink-muted hover:text-ink"
    }`;

  return (
    <main class="h-full flex flex-col px-6 py-5 overflow-y-auto pb-32">

      {/* Header */}
      <h1 class="text-ink text-2xl font-bold">Library</h1>

      {/* Search Bar */}
      <div class="relative mt-5">
        <MagnifyingGlass
          size={14}
          class="absolute left-3 top-1/2 -translate-y-1/2
            text-ink-muted pointer-events-none"
        />
        <input
          type="text"
          placeholder="Search songs..."
          class="w-full bg-field border border-line-strong
            rounded-lg pl-9 pr-4 py-2.5 text-sm text-ink
            
            focus:outline-none focus:border-accent
            transition-colors"
          value={searchQuery()}
          onInput={(e) => setSearchQuery(e.currentTarget.value)}
        />
      </div>

      {/* ── Playlists ─────────────────────────────────────────── */}
      <div class="flex items-center justify-between mt-10 mb-3">
        <p class="text-xs font-semibold uppercase tracking-widest text-ink-muted">Playlists</p>
        <button
          onClick={createPlaylist}
          class="flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors duration-150"
        >
          <Plus size={12} />
          New
        </button>
      </div>

      <Show
        when={playlists().length > 0}
        fallback={<p class="text-sm text-ink-muted">No playlists yet.</p>}
      >
        <PlaylistGrid
          playlists={playlists()}
          onNavigate={(id) => navigate(`/playlist/${id}`)}
          onContextMenu={handlePlaylistContextMenu}
        />
      </Show>

      {/* ── Albums ────────────────────────────────────────────── */}
      {/* no "New" button: albums come from the songs themselves */}
      <p class="mt-12 mb-3 text-xs font-semibold uppercase tracking-widest text-ink-muted">Albums</p>

      <Show
        when={albums().length > 0}
        fallback={<p class="text-sm text-ink-muted">No albums yet.</p>}
      >
        <AlbumGrid albums={albums()} onNavigate={(id) => navigate(`/album/${id}`)} />
      </Show>

      {/* ── Songs ─────────────────────────────────────────────── */}
      <div class="flex items-center justify-between mt-12 mb-3">
        <p class="text-xs font-semibold uppercase tracking-widest text-ink-muted">Songs</p>

        <div class="flex items-center gap-3">
          {/* View mode toggle — scoped to songs only, playlists are always grid */}
          <div class="flex items-center bg-raised rounded-md p-0.5 gap-0.5">
            <button onClick={() => setViewMode("grid")} title="Grid view" class={toggleBtnClass("grid")}>
              <SquaresFour size={11} />
            </button>
            <button onClick={() => setViewMode("list")} title="List view" class={toggleBtnClass("list")}>
              <ListBullets size={11} />
            </button>
          </div>

          <button
            onClick={selectAudioFiles}
            class="flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors duration-150"
          >
            <Plus size={12} />
            Add
          </button>
        </div>
      </div>

      <Show
        when={filteredTracks().length > 0}
        fallback={
          <p class="text-sm text-ink-muted">
            {searchQuery() ? "No songs match your search." : "No songs yet."}
          </p>
        }
      >
        {/* ── Grid view ── */}
        <Show when={viewMode() === "grid"}>
          <TrackGrid
            tracks={filteredTracks()}
            currentPath={currentPath}
            isPlaying={isPlaying}
            onTrackClick={handleTrackClick}
            onContextMenu={handleContextMenu}
          />
        </Show>

        {/* ── List view ── */}
        <Show when={viewMode() === "list"}>
          <TrackList
            tracks={filteredTracks()}
            currentPath={currentPath}
            isPlaying={isPlaying}
            onTrackClick={handleTrackClick}
            onContextMenu={handleContextMenu}
          />
        </Show>
      </Show>

      {/* Context menu for tracks */}
      <ContextMenu
        show={contextMenu().show}
        x={contextMenu().x}
        y={contextMenu().y}
        title={contextMenu().track?.title}
        actions={[
          { label: "Play next", icon: Queue, onClick: playTrackNext },
          { label: "Add to queue", icon: ListPlus, onClick: addTrackToQueue },
        ]}
        onClose={() => setContextMenu({ ...contextMenu(), show: false })}
        onDelete={handleDelete}
      />

      {/* Context menu for playlists */}
      <ContextMenu
        show={playlistContextMenu().show}
        x={playlistContextMenu().x}
        y={playlistContextMenu().y}
        title={playlistContextMenu().playlist?.name}
        deleteLabel="Delete Playlist"
        actions={pinAction()}
        onClose={() => setPlaylistContextMenu({ ...playlistContextMenu(), show: false })}
        onDelete={handleDeletePlaylist}
      />

      <Modal
        filePath={currentUploadPath()}
        title={meta().title}
        artist={meta().artist}
        artists={meta().artists}
        album={meta().album}
        albumArtist={meta().albumArtist}
        albumArtists={meta().albumArtists}
        trackNumber={meta().trackNumber}
        discNumber={meta().discNumber}
        onConfirmed={refreshSongs}
        fileFormat={meta().fileFormat}
        fileSize={meta().fileSize}
        durationMs={meta().duration}
        thumbnailBase64={meta().thumbBase64}
        thumbnailMime={meta().thumbMime}
      />
    </main>
  );
}