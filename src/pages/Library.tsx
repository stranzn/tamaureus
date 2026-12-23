import { Show } from "solid-js";
import {
  Plus,
  SquaresFour,
  ListBullets,
  Queue,
  ListPlus,
} from "../components/icons";
import ContextMenu from "../components/context-menu";
import PlaylistGrid from "../components/library/PlaylistGrid";
import AlbumGrid from "../components/library/AlbumGrid";
import TrackGrid from "../components/library/TrackGrid";
import TrackList from "../components/library/TrackList";
import { useLibrary } from "../types/useLibrary";

export default function Library() {
  const {
    playlists, albums, tracks,
    viewMode, setViewMode,
    currentPath, isPlaying,
    contextMenu, setContextMenu,
    playlistContextMenu, setPlaylistContextMenu,
    handleContextMenu, handlePlaylistContextMenu,
    handleDelete, handleDeletePlaylist, playlistActions,
    handleTrackClick, playTrackNext, addTrackToQueue, selectAudioFiles, createPlaylist,
    Modal, currentUploadPath, meta,
    navigate,
  } = useLibrary();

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

      {/* ── Playlists ─────────────────────────────────────────── */}
      <div class="flex items-center justify-between mt-8 mb-3">
        <p class="text-base font-semibold text-ink">Playlists</p>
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
      <p class="mt-12 mb-3 text-base font-semibold text-ink">Albums</p>

      <Show
        when={albums().length > 0}
        fallback={<p class="text-sm text-ink-muted">No albums yet.</p>}
      >
        <AlbumGrid albums={albums()} onNavigate={(id) => navigate(`/album/${id}`)} />
      </Show>

      {/* ── Songs ─────────────────────────────────────────────── */}
      <div class="flex items-center justify-between mt-12 mb-3">
        <p class="text-base font-semibold text-ink">Songs</p>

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
        when={tracks().length > 0}
        fallback={<p class="text-sm text-ink-muted">No songs yet.</p>}
      >
        {/* ── Grid view ── */}
        <Show when={viewMode() === "grid"}>
          <TrackGrid
            tracks={tracks()}
            currentPath={currentPath}
            isPlaying={isPlaying}
            onTrackClick={handleTrackClick}
            onContextMenu={handleContextMenu}
          />
        </Show>

        {/* ── List view ── */}
        <Show when={viewMode() === "list"}>
          <TrackList
            tracks={tracks()}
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
        actions={playlistActions()}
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
        fileFormat={meta().fileFormat}
        fileSize={meta().fileSize}
        durationMs={meta().duration}
        thumbnailBase64={meta().thumbBase64}
        thumbnailMime={meta().thumbMime}
      />
    </main>
  );
}