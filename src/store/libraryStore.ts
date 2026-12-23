import { createSignal } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import type { Album, Track } from "../types/library";

// shared by the Library page and the search, so both show the same songs and albums
const [tracks, setTracks] = createSignal<Track[]>([]);
const [albums, setAlbums] = createSignal<Album[]>([]);
const [songsLoaded, setSongsLoaded] = createSignal(false);

// call after adding songs. Songs and albums change together: an album exists as long as
// it has songs
async function loadSongs() {
  try {
    const [trackData, albumData] = await Promise.all([
      invoke<Track[]>("get_tracks_with_names"),
      invoke<Album[]>("get_albums"),
    ]);
    setTracks(trackData);
    setAlbums(albumData);
    setSongsLoaded(true);
  } catch (err) {
    console.error("Failed to load songs:", err);
  }
}

export { tracks, setTracks, albums, setAlbums, songsLoaded, loadSongs };
