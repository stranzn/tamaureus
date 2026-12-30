import { useNavigate, useParams } from "@solidjs/router";
import { createMemo, createSignal, onMount, Show } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { tell } from "../store/dialogStore";
import { playerStore } from "../store/playerStore";
import PlaylistHeader from "../components/playlist/PlaylistHeader";
import PlaylistTrackList from "../components/playlist/PlaylistTrackList";
import LibraryPicker from "../components/playlist/LibraryPicker";
import { createSongMenu } from "../components/song-menu";

import { queueStore } from "../store/queueStore";
import { loadPlaylists, pinnedPlaylists, setPlaylistPinned } from "../store/playlistStore";
import { imageUrl } from "../utils/image";

// The menu can jump straight from one playlist to another, which only changes the id in
// the URL. keyed rebuilds the page for each id, so nothing carries over between playlists
export default function Playlist() {
  const params = useParams<{ id: string }>();
  return (
    <Show when={params.id} keyed>
      {(id) => <PlaylistView id={Number(id)} />}
    </Show>
  );
}

function PlaylistView(props: { id: number }) {
  const navigate = useNavigate();
  const { currentPath, isPlaying, pauseAudio, resumeAudio } =
    playerStore;

  // ── Loading ──────────────────────────────────────────────────
  const [isLoading, setIsLoading] = createSignal(true);

  // ── Mode ─────────────────────────────────────────────────────
  const [isEditing, setIsEditing] = createSignal(false);

  // ── Committed state (source of truth in view mode) ───────────
  // const [playlistId, setPlaylistId] = createSignal<number | null>(null);
  const [playlistName, setPlaylistName] = createSignal("");
  const [description, setDescription] = createSignal("");
  const [coverPath, setCoverPath] = createSignal<string | null>(null);
  const [coverAssetUrl, setCoverAssetUrl] = createSignal<string | null>(null);
  const [playlistTracks, setPlaylistTracks] = createSignal<any[]>([]);

  // ── Draft state (mutated during editing, discarded on Cancel) ─
  const [draftName, setDraftName] = createSignal("");
  const [draftDescription, setDraftDescription] = createSignal("");
  const [draftCoverPath, setDraftCoverPath] = createSignal<string | null>(null);
  const [draftCoverAssetUrl, setDraftCoverAssetUrl] = createSignal<
    string | null
  >(null);
  const [draftTracks, setDraftTracks] = createSignal<any[]>([]);

  // ── Library + search ─────────────────────────────────────────
  const [libraryTracks, setLibraryTracks] = createSignal<any[]>([]);
  const [searchQuery, setSearchQuery] = createSignal("");

  // ── Drag state ────────────────────────────────────────────────
  const [dragIndex, setDragIndex] = createSignal<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = createSignal<number | null>(null);

  // ── Save state ────────────────────────────────────────────────
  const [isSaving, setIsSaving] = createSignal(false);
  const [saveSuccess, setSaveSuccess] = createSignal(false);

  // ── Derived ───────────────────────────────────────────────────
  // Cover grid uses draft tracks in edit mode, committed tracks in view mode
  const activeTracks = createMemo(() =>
    isEditing() ? draftTracks() : playlistTracks(),
  );

  const covers = createMemo(() =>
    activeTracks()
      .filter((t) => t.cover)
      .slice(0, 4)
      .map((t) => t.cover),
  );

  const isPinned = () => pinnedPlaylists().some((p) => p.id === props.id);

  const totalDuration = createMemo(() => {
    const ms = activeTracks().reduce((sum, t) => sum + (t.duration_ms ?? 0), 0);
    const mins = Math.floor(ms / 60000);
    const secs = Math.floor((ms % 60000) / 1000);
    return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
  });

  const filteredLibrary = createMemo(() =>
    libraryTracks().filter(
      (t) =>
        !draftTracks().some((pt) => pt.file_path === t.file_path) &&
        (t.title?.toLowerCase().includes(searchQuery().toLowerCase()) ||
          t.artist_name?.toLowerCase().includes(searchQuery().toLowerCase())),
    ),
  );

  // ── Mount: load data ──────────────────────────────────────────
  onMount(async () => {
    setIsLoading(true);
    try {
      // Always load the full library in parallel
      const [libraryData, playlist, tracks] = await Promise.all([
        invoke<any[]>("get_tracks_with_names"),
        invoke<any>("get_playlist", { id: props.id }),
        invoke<any[]>("get_playlist_tracks", { playlistId: props.id }),
      ]);

      setLibraryTracks(libraryData);
      // setPlaylistId(playlist.id);
      setPlaylistName(playlist.name);
      setDescription(playlist.description ?? "");
      setPlaylistTracks(tracks);

      if (playlist.cover_path) {
        setCoverPath(playlist.cover_path);
        try {
          const base64 = await invoke<string>("read_file_as_base64", {
            path: playlist.cover_path,
          });
          const ext = playlist.cover_path.split(".").pop()?.toLowerCase();
          const mime =
            ext === "png"
              ? "image/png"
              : ext === "webp"
                ? "image/webp"
                : "image/jpeg";
          setCoverAssetUrl(imageUrl(base64, mime));
        } catch (err) {
          console.error("Failed to load cover:", err);
        }
      }

      // Fresh playlists (created with default name) start in edit mode
      const isBrandNew =
        /^New Playlist( \d+)?$/.test(playlist.name) && tracks.length === 0;
      if (isBrandNew) {
        await openEditMode(
          playlist.name,
          playlist.description ?? "",
          playlist.cover_path,
          tracks,
        );
      } else {
        setIsEditing(false);
      }
    } catch (err) {
      console.error("Failed to load playlist:", err);
    } finally {
      setIsLoading(false);
    }
  });

  // ── Right-click menu ──────────────────────────────────────────
  const { openMenu, SongMenu } = createSongMenu(async () => {
    try {
      const [libraryData, tracks] = await Promise.all([
        invoke<any[]>("get_tracks_with_names"),
        invoke<any[]>("get_playlist_tracks", { playlistId: props.id }),
      ]);
      setLibraryTracks(libraryData);
      setPlaylistTracks(tracks);
    } catch (err) {
      console.error("Failed to reload the playlist:", err);
    }
  });

  // ── Mode transitions ──────────────────────────────────────────
  async function openEditMode(
    name: string,
    desc: string,
    cp: string | null,
    tracks: any[],
  ) {
    setDraftName(name);
    setDraftDescription(desc);
    setDraftCoverPath(cp);
    setDraftTracks([...tracks]);

    if (cp) {
      try {
        const base64 = await invoke<string>("read_file_as_base64", {
          path: cp,
        });
        const ext = cp.split(".").pop()?.toLowerCase();
        const mime =
          ext === "png"
            ? "image/png"
            : ext === "webp"
              ? "image/webp"
              : "image/jpeg";
        setDraftCoverAssetUrl(imageUrl(base64, mime));
      } catch (err) {
        console.error("Failed to load cover:", err);
        setDraftCoverAssetUrl(null);
      }
    } else {
      setDraftCoverAssetUrl(null);
      console.log("No cover path provided, using default thumbnail");
    }

    setIsEditing(true);
  }

  const handleEdit = () =>
    openEditMode(playlistName(), description(), coverPath(), playlistTracks());

  const handleCancel = () => {
    setIsEditing(false);
    setSearchQuery("");
  };

  // ── Save ──────────────────────────────────────────────────────
  const handleSave = async () => {
    setIsSaving(true);
    try {
      await invoke("update_playlist", {
        id: props.id,
        name: draftName(),
        description: draftDescription() || null,
        coverPath: draftCoverPath() || null,
        trackIds: draftTracks().map((t) => t.id),
        knownIds: playlistTracks().map((t) => t.id),
      });

      loadPlaylists();
      // a download may have added songs in the meantime
      const savedTracks = await invoke<any[]>("get_playlist_tracks", {
        playlistId: props.id,
      }).catch(() => [...draftTracks()]);

      // Commit drafts → real state
      setPlaylistName(draftName());
      setDescription(draftDescription());
      setCoverPath(draftCoverPath());
      setCoverAssetUrl(draftCoverAssetUrl());
      setPlaylistTracks(savedTracks);

      setSaveSuccess(true);
      setTimeout(() => {
        setSaveSuccess(false);
        setIsEditing(false);
        setSearchQuery("");
      }, 1200);
    } catch (err) {
      console.error("Failed to save:", err);
      void tell("The playlist couldn't be saved", String(err));
    } finally {
      setIsSaving(false);
    }
  };

  // ── Cover ─────────────────────────────────────────────────────
  const handleCoverClick = async () => {
    console.log("handleCoverClick fired");
    if (!isEditing()) return;
    const path = await open({
      multiple: false,
      title: "Select a cover",
      filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }],
    });
    if (path && typeof path === "string") {
      setDraftCoverPath(path);
      try {
        const base64 = await invoke<string>("read_file_as_base64", { path });
        // detect mime type from extension
        const ext = path.split(".").pop()?.toLowerCase();
        const mime =
          ext === "png"
            ? "image/png"
            : ext === "webp"
              ? "image/webp"
              : "image/jpeg";
        setDraftCoverAssetUrl(imageUrl(base64, mime));
      } catch (err) {
        console.error("Failed to read cover image:", err);
      }
    }
  };

  // ── Track operations ──────────────────────────────────────────
  const addTrack = (track: any) => setDraftTracks((p) => [...p, track]);
  const removeTrack = (fp: string) =>
    setDraftTracks((p) => p.filter((t) => t.file_path !== fp));

  // ── Drag & drop ───────────────────────────────────────────────
  const handleDragStart = (i: number) => setDragIndex(i);
  const handleDragOver = (e: DragEvent, i: number) => {
    if (dragIndex() === null) return; // something other than a song from this list
    e.preventDefault();
    setDragOverIndex(i);
  };
  const endDrag = () => {
    setDragIndex(null);
    setDragOverIndex(null);
  };
  const handleDrop = () => {
    const from = dragIndex(),
      to = dragOverIndex();
    if (from !== null && to !== null && from !== to) {
      const arr = [...draftTracks()];
      const [moved] = arr.splice(from, 1);
      arr.splice(to, 0, moved);
      setDraftTracks(arr);
    }
    endDrag();
  };


  const source = `playlist:${props.id}` as const;

  // the current song, if it's one of this playlist's and was played from here
  const playingPath = createMemo(() =>
    queueStore.isPlayingFrom(source) &&
    playlistTracks().some((t) => t.file_path === currentPath())
      ? currentPath()
      : null,
  );

  const handlePlayHeader = async () => {
      const tracks = playlistTracks();
      if (!tracks[0]) return;

      if (playingPath()) {
        await playerStore.togglePlay();
        return;
      }

      await handlePlay(); // no track arg → defaults to tracks[0], same as clicking the first row
  };


  const handlePlay = async (track?: any) => {
      try {
        const tracks = playlistTracks();
        const toPlay = track ?? tracks[0];
        if (!toPlay) return;

        if (playingPath() === toPlay.file_path) {
          isPlaying() ? pauseAudio() : resumeAudio();
          return;
        }

        // the whole playlist becomes the queue, starting at the clicked song
        const clickedIndex = Math.max(0, tracks.indexOf(toPlay));
        await queueStore.playTracks(
          tracks.map((t) => t.id),
          clickedIndex,
          { source },
        );
      } catch (e) {
        console.error("Failed to play playlist:", e);
      }
  };

  // shuffle play: random first song, the rest of the playlist shuffled after it,
  // and shuffle stays on (so the queue sidebar and shuffle button agree)
  const handleShuffle = async () => {
    const tracks = playlistTracks();
    if (tracks.length === 0) return;
    const start = Math.floor(Math.random() * tracks.length);
    await queueStore.playTracks(
      tracks.map((t) => t.id),
      start,
      { shuffle: true, source },
    );
  };

  // Remove playlist cover
  const handleCoverRemove = () => {
    setDraftCoverPath(null);
    setDraftCoverAssetUrl(null);
  };

  // ── Render ────────────────────────────────────────────────────
  return (
    <Show
      when={!isLoading()}
      fallback={
        <div class="h-full flex items-center justify-center text-ink-muted text-sm">
          Loading…
        </div>
      }
    >
      <main class="h-full flex flex-col overflow-hidden">
        <PlaylistHeader
          name={isEditing() ? draftName() : playlistName()}
          description={isEditing() ? draftDescription() : description()}
          coverAssetUrl={isEditing() ? draftCoverAssetUrl() : coverAssetUrl()}
          covers={covers()}
          trackCount={activeTracks().length}
          totalDuration={totalDuration()}
          isEditing={isEditing()}
          isPinned={isPinned()}
          isPlaying={!!playingPath() && isPlaying()}
          isSaving={isSaving()}
          saveSuccess={saveSuccess()}
          onBack={() => navigate(-1)}
          onTogglePin={() => setPlaylistPinned(props.id, !isPinned())}
          onEdit={handleEdit}
          onSave={handleSave}
          onCancel={handleCancel}
          onCoverClick={handleCoverClick}
          onNameChange={setDraftName}
          onDescriptionChange={setDraftDescription}
          onPlay={handlePlayHeader}
          onShuffle={handleShuffle}
          onCoverRemove={handleCoverRemove}
        />

        <div class="h-px bg-line mx-6 shrink-0" />

        <Show
          when={isEditing()}
          fallback={
            <PlaylistTrackList
              tracks={playlistTracks()}
              isEditing={false}
              currentPath={playingPath()}
              isPlaying={isPlaying()}
              onPlay={handlePlay}
              onContextMenu={openMenu}
            />
          }
        >
          <div class="flex flex-1 min-h-0">
            <PlaylistTrackList
              tracks={draftTracks()}
              isEditing={true}
              dragIndex={dragIndex()}
              dragOverIndex={dragOverIndex()}
              onRemove={removeTrack}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragLeave={() => setDragOverIndex(null)}
              onDrop={handleDrop}
              onDragEnd={endDrag}
            />
            <div class="w-px bg-line my-4 shrink-0" />
            <LibraryPicker
              tracks={filteredLibrary()}
              searchQuery={searchQuery()}
              onSearchChange={setSearchQuery}
              onAdd={addTrack}
            />
          </div>
        </Show>
        <SongMenu />
      </main>
    </Show>
  );
}
