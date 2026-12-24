import { createSignal } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import type { Playlist } from "../types/library";
import { imageUrl } from "../utils/image";

// shared by the menu and the Library page, so both show the same playlists
const [playlists, setPlaylists] = createSignal<Playlist[]>([]);

const MIME_BY_EXT: Record<string, string> = { png: "image/png", webp: "image/webp" };

async function readCover(path: string | null): Promise<string | null> {
  if (!path) return null;
  try {
    const base64 = await invoke<string>("read_file_as_base64", { path });
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    return imageUrl(base64, MIME_BY_EXT[ext]);
  } catch {
    return null;
  }
}

// call after anything that changes a playlist's name, cover or songs
async function loadPlaylists() {
  try {
    const rows = await invoke<any[]>("get_playlists_with_previews");
    setPlaylists(
      await Promise.all(
        rows.map(async (p) => ({
          ...p,
          cover_url: await readCover(p.cover_path),
          thumbnails: [1, 2, 3, 4]
            .filter((n) => p[`thumb${n}_base64`])
            .map((n) => ({ base64: p[`thumb${n}_base64`], mime: p[`thumb${n}_mime`] })),
        })),
      ),
    );
  } catch (err) {
    console.error("Failed to load playlists:", err);
  }
}

// shown in the sidebar, in the order they were pinned
const pinnedPlaylists = () =>
  playlists()
    .filter((p) => p.pin_position !== null)
    .sort((a, b) => a.pin_position! - b.pin_position!);

async function setPlaylistPinned(id: number, pinned: boolean) {
  try {
    const pin_position = await invoke<number | null>("set_playlist_pinned", { id, pinned });
    setPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, pin_position } : p)));
  } catch (err) {
    console.error("Failed to pin or unpin playlist:", err);
  }
}

export { playlists, setPlaylists, pinnedPlaylists, setPlaylistPinned, loadPlaylists };
