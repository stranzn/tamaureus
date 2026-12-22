import { createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { invoke } from "@tauri-apps/api/core";
import { open, ask } from "@tauri-apps/plugin-dialog";
import { musicUpload } from "../components/modals/music_upload";
import { playerStore } from "../store/playerStore";
import type { Track, Playlist, Album } from "../types/library";
import { queueStore } from "../store/queueStore";
import { deleteFilesOnRemove } from "../store/settingsStore";
import { loadPlaylists, playlists, setPlaylists } from "../store/playlistStore";

export function useLibrary() {
  const { currentPath, isPlaying, pauseAudio, resumeAudio } =
    playerStore;
  const navigate = useNavigate();
  const { Modal, openModal } = musicUpload();

  const [tracks, setTracks] = createSignal<Track[]>([]);
  const [albums, setAlbums] = createSignal<Album[]>([]);
  const [searchQuery, setSearchQuery] = createSignal("");
  const [viewMode, setViewMode] = createSignal<"grid" | "list">("grid");
  const [currentUploadPath, setCurrentUploadPath] = createSignal("");
  const [meta, setMeta] = createSignal({
    title: "",
    artist: "",
    artists: [] as string[],
    album: "",
    albumArtist: null as string | null,
    albumArtists: [] as string[],
    trackNumber: null as number | null,
    discNumber: null as number | null,
    fileFormat: "",
    fileSize: 0,
    duration: 0,
    thumbBase64: "",
    thumbMime: "",
  });

  const [contextMenu, setContextMenu] = createSignal({
    show: false,
    x: 0,
    y: 0,
    track: null as Track | null,
  });

  const [playlistContextMenu, setPlaylistContextMenu] = createSignal({
    show: false,
    x: 0,
    y: 0,
    playlist: null as Playlist | null,
  });

  const filteredTracks = createMemo(() =>
    tracks().filter((t) =>
      t.title?.toLowerCase().includes(searchQuery().toLowerCase()),
    ),
  );

  const handleGlobalClick = () => {
    if (contextMenu().show) setContextMenu({ ...contextMenu(), show: false });
    if (playlistContextMenu().show)
      setPlaylistContextMenu({ ...playlistContextMenu(), show: false });
  };

  onMount(() => document.addEventListener("click", handleGlobalClick));
  onCleanup(() => document.removeEventListener("click", handleGlobalClick));

  // songs and albums change together: an album exists as long as it has songs
  const refreshSongs = async () => {
    try {
      const [trackData, albumData] = await Promise.all([
        invoke<Track[]>("get_tracks_with_names"),
        invoke<Album[]>("get_albums"),
      ]);
      setTracks(trackData);
      setAlbums(albumData);
    } catch (err) {
      console.error("Failed to load songs:", err);
    }
  };

  // playlists are loaded by the menu, which is always there next to this page
  onMount(refreshSongs);

  const handleContextMenu = (e: MouseEvent, track: Track) => {
    e.preventDefault();
    setContextMenu({ show: true, x: e.pageX, y: e.pageY, track });
  };

  const handlePlaylistContextMenu = (e: MouseEvent, playlist: Playlist) => {
    e.preventDefault();
    setPlaylistContextMenu({ show: true, x: e.pageX, y: e.pageY, playlist });
  };

  const handleDelete = async () => {
    const track = contextMenu().track;
    setContextMenu({ ...contextMenu(), show: false });
    if (!track) return;

    const confirmed = await ask(
      deleteFilesOnRemove()
        ? `Are you sure you want to delete "${track.title}"?\nThis will delete the file from your system.`
        : `Remove "${track.title}" from your library?`,
      { title: "Delete Track", kind: "warning" },
    );

    if (!confirmed) return;

    try {
      // removes the track from the database and from the queue; true = it was playing
      const currentRemoved = await invoke<boolean>("remove_track", { trackId: track.id });

      // update ui right away — library removal already succeeded regardless
      // of whether the file delete below succeeds
      setTracks((prev) => prev.filter((t) => t.file_path !== track.file_path));
      setAlbums(await invoke<Album[]>("get_albums"));
      loadPlaylists(); // the song may have been in some of them
      await queueStore.handleTrackDeleted(currentRemoved);

      if (deleteFilesOnRemove()) {
        await invoke("delete_track_file", { srcFile: track.file_path }); // deletes track from filesystem
      }
    } catch (err) {
      console.error("failed to delete:", err);
    }
  };

  const handleDeletePlaylist = async () => {
    const playlist = playlistContextMenu().playlist;
    setPlaylistContextMenu({ ...playlistContextMenu(), show: false });
    if (!playlist) return;

    const confirm = await ask(
      `Are you sure you want to delete "${playlist.name}"?\nThis cannot be undone.`,
      { title: "Delete Playlist", kind: "warning" },
    );
    if (confirm) {
      try {
        await invoke("delete_playlist", { id: playlist.id });
        setPlaylists((prev) => prev.filter((p) => p.id !== playlist.id));
      } catch (err) {
        console.error("Failed to delete playlist:", err);
      }
    }
  };

  async function selectAudioFiles() {
    const srcPath = await open({
      multiple: false,
      title: "Select Music Tracks",
      filters: [
        {
          name: "Audio Files",
          extensions: ["mp3", "wav", "ogg", "m4a", "flac"],
        },
      ],
    });

    if (srcPath && typeof srcPath === "string") {
      setCurrentUploadPath(srcPath);
      try {
        const metadata = await invoke<any>("get_track_metadata", {
          path: srcPath,
        });
        setMeta({
          title: metadata.title,
          artist: metadata.artist,
          artists: metadata.artists,
          album: metadata.album,
          albumArtist: metadata.album_artist,
          albumArtists: metadata.album_artists,
          trackNumber: metadata.track_number,
          discNumber: metadata.disc_number,
          fileFormat: metadata.file_format,
          fileSize: metadata.file_size,
          duration: metadata.duration_ms,
          thumbBase64: metadata.thumbnail_base64,
          thumbMime: metadata.thumbnail_mime,
        });
        openModal();
      } catch (err) {
        console.error(err);
      }
    }
  }

  const createPlaylist = async () => {
    try {
      const newId = await invoke<number>("save_playlist", {
        name: "New Playlist",
        description: null,
        coverPath: null,
        trackIds: [],
      });
      loadPlaylists();
      navigate(`/playlist/${newId}`);
    } catch (err) {
      console.error("Failed to create playlist:", err);
    }
  };

  // Extracted to avoid duplicating play/pause logic across both view modes.
  // Clicking a song plays the list you're looking at (search results included),
  // starting at that song — like any local music player
  const handleTrackClick = (track: Track) => {
    if (currentPath() === track.file_path) {
      isPlaying() ? pauseAudio() : resumeAudio();
      return;
    }
    const visible = filteredTracks();
    const index = visible.findIndex((t) => t.id === track.id);
    queueStore.playTracks(
      visible.map((t) => t.id),
      Math.max(0, index),
    );
  };

  const playTrackNext = () => {
    const track = contextMenu().track;
    if (track) queueStore.playNext([track.id]);
  };

  const addTrackToQueue = () => {
    const track = contextMenu().track;
    if (track) queueStore.addToQueue([track.id]);
  };

  return {
    // State
    tracks,
    playlists,
    albums,
    refreshSongs,
    searchQuery,
    setSearchQuery,
    viewMode,
    setViewMode,
    filteredTracks,
    contextMenu,
    setContextMenu,
    playlistContextMenu,
    setPlaylistContextMenu,
    // Player accessors — passed as functions so children stay reactive
    currentPath,
    isPlaying,
    // Handlers
    handleContextMenu,
    handlePlaylistContextMenu,
    handleDelete,
    handleDeletePlaylist,
    handleTrackClick,
    playTrackNext,
    addTrackToQueue,
    selectAudioFiles,
    createPlaylist,
    // Upload modal
    Modal,
    currentUploadPath,
    meta,
    // Navigation
    navigate,
  };
}
