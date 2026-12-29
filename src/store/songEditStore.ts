import { createSignal } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import type { SongFields } from "../components/modals/song-details";

interface LibrarySong extends SongFields {
  upload_year: number | null;
  file_size: number;
  duration_ms: number;
  file_format: string;
  thumbnail_base64?: string;
  thumbnail_mime?: string;
}

// mirrors the Rust EditedTrack struct
export interface EditedTrack {
  album_id: number | null;
  file_error: string | null; // the library is changed, but the file couldn't be
}

export interface Editing {
  id: number;
  song: LibrarySong;
  // for pages with a list of songs of their own
  onSaved?: (song: EditedTrack) => void;
}

// the song in the edit window, null = closed. Not in the window's own file: when the dev
// server swaps that one, the menus would keep opening the window that's gone
export const [editing, setEditing] = createSignal<Editing | null>(null);

// opens the window to change the title, artists, album and release year of a song of the library
export async function editSong(id: number, onSaved?: Editing["onSaved"]) {
  try {
    const song = await invoke<LibrarySong>("get_track_fields", { trackId: id });
    setEditing({ id, song, onSaved });
  } catch (err) {
    console.error("Failed to load the song:", err);
  }
}
