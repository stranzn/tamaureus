import { createSignal, onCleanup, onMount, Show } from "solid-js";
import {
  Plus,
  SquaresFour,
  ListBullets,
  Queue,
  ListPlus,
  PencilSimple,
} from "../components/icons";
import ContextMenu from "../components/context-menu";
import PlaylistGrid from "../components/library/PlaylistGrid";
import AlbumGrid from "../components/library/AlbumGrid";
import TrackGrid from "../components/library/TrackGrid";
import TrackList from "../components/library/TrackList";
import { useLibrary } from "../types/useLibrary";

const PREVIEW_ROWS = 2; // of playlists and of albums until "Show all", so the songs below aren't buried

// the columns of PlaylistGrid and AlbumGrid: as many 9rem covers as fit, 1rem apart
const COVER_WIDTH = 144;
const COVER_GAP = 16;

// out here so they're still open after going to a playlist or album and back
const [allPlaylists, setAllPlaylists] = createSignal(false);
const [allAlbums, setAllAlbums] = createSignal(false);

export default function Library() {
  const {
    playlists, albums, tracks,
    viewMode, setViewMode,
    currentPath, isPlaying,
    contextMenu, setContextMenu,
    playlistContextMenu, setPlaylistContextMenu,
    handleContextMenu, handlePlaylistContextMenu,
    handleDelete, handleDeletePlaylist, playlistActions,
    handleTrackClick, playTrackNext, addTrackToQueue, editTrack, selectAudioFiles, createPlaylist,
    Modal, currentUploadPath, meta,
    navigate,
  } = useLibrary();

  // whole rows, whatever the size of the window
  const [columns, setColumns] = createSignal(4);
  const previewCount = () => columns() * PREVIEW_ROWS;
  let playlistsHeader!: HTMLDivElement; // as wide as the grids

  onMount(() => {
    const observer = new ResizeObserver(([entry]) => {
      const fit = Math.floor((entry.contentRect.width + COVER_GAP) / (COVER_WIDTH + COVER_GAP));
      setColumns(Math.max(1, fit));
    });
    observer.observe(playlistsHeader);
    onCleanup(() => observer.disconnect());
  });

  const shownPlaylists = () => (allPlaylists() ? playlists() : playlists().slice(0, previewCount()));
  const shownAlbums = () => (allAlbums() ? albums() : albums().slice(0, previewCount()));

  const toggleBtnClass = (mode: "grid" | "list") =>
    `flex items-center justify-center w-7 h-7 rounded-md transition-colors ${
      viewMode() === mode
        ? "bg-accent-soft text-accent"
        : "text-ink-muted hover:text-ink hover:bg-raised"
    }`;

  return (
    <main class="h-full flex flex-col px-6 pt-1 overflow-y-auto pb-32">

      {/* the open tab in the menu already shows it, so only for screen readers. pt-1 puts the first
          heading next to the first tab */}
      <h1 class="sr-only">Library</h1>

      {/* ── Playlists ─────────────────────────────────────────── */}
      <div ref={playlistsHeader} class="flex items-center justify-between mb-3">
        <p class="text-base font-semibold text-ink">Playlists</p>
        <div class="flex items-center gap-4">
          <ShowAll
            total={playlists().length}
            preview={previewCount()}
            open={allPlaylists()}
            onToggle={() => setAllPlaylists(!allPlaylists())}
          />
          <button
            onClick={createPlaylist}
            class="flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors"
          >
            <Plus size={12} />
            New
          </button>
        </div>
      </div>

      <Show
        when={playlists().length > 0}
        fallback={<p class="text-sm text-ink-muted">No playlists yet</p>}
      >
        <PlaylistGrid
          playlists={shownPlaylists()}
          onNavigate={(id) => navigate(`/playlist/${id}`)}
          onContextMenu={handlePlaylistContextMenu}
        />
      </Show>

      {/* ── Albums ────────────────────────────────────────────── */}
      {/* no "New" button: albums come from the songs themselves */}
      <div class="flex items-center justify-between mt-12 mb-3">
        <p class="text-base font-semibold text-ink">Albums</p>
        <ShowAll
          total={albums().length}
          preview={previewCount()}
          open={allAlbums()}
          onToggle={() => setAllAlbums(!allAlbums())}
        />
      </div>

      <Show
        when={albums().length > 0}
        fallback={<p class="text-sm text-ink-muted">No albums yet</p>}
      >
        <AlbumGrid albums={shownAlbums()} onNavigate={(id) => navigate(`/album/${id}`)} />
      </Show>

      {/* ── Songs ─────────────────────────────────────────────── */}
      <div class="flex items-center justify-between mt-12 mb-3">
        <p class="text-base font-semibold text-ink">Songs</p>

        <div class="flex items-center gap-3">
          {/* View mode toggle — scoped to songs only, playlists are always grid */}
          <div class="flex items-center gap-1">
            <button onClick={() => setViewMode("list")} title="List view" aria-label="List view" aria-pressed={viewMode() === "list"} class={toggleBtnClass("list")}>
              <ListBullets size={16} />
            </button>
            <button onClick={() => setViewMode("grid")} title="Grid view" aria-label="Grid view" aria-pressed={viewMode() === "grid"} class={toggleBtnClass("grid")}>
              <SquaresFour size={16} />
            </button>
          </div>

          <button
            onClick={selectAudioFiles}
            class="flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors"
          >
            <Plus size={12} />
            Add
          </button>
        </div>
      </div>

      <Show
        when={tracks().length > 0}
        fallback={<p class="text-sm text-ink-muted">No songs yet</p>}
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
            columns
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
          { label: "Edit metadata", icon: PencilSimple, onClick: editTrack },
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
        deleteLabel="Delete playlist"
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
        releaseYear={meta().releaseYear}
        fileFormat={meta().fileFormat}
        fileSize={meta().fileSize}
        durationMs={meta().duration}
        thumbnailBase64={meta().thumbBase64}
        thumbnailMime={meta().thumbMime}
      />
    </main>
  );
}

function ShowAll(props: { total: number; preview: number; open: boolean; onToggle: () => void }) {
  return (
    <Show when={props.total > props.preview}>
      <button
        onClick={props.onToggle}
        aria-expanded={props.open}
        class="text-xs font-medium text-accent hover:text-accent-hover transition-colors"
      >
        {props.open ? "Show less" : `Show all ${props.total}`}
      </button>
    </Show>
  );
}
