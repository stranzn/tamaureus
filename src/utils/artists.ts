import { invoke } from "@tauri-apps/api/core";
import type { ArtistCredit } from "../types/library";

// who a credit like "A feat. B" refers to. listed: the names, if the source has them apart
export async function splitCredit(text: string, listed: string[] = []): Promise<ArtistCredit[]> {
  try {
    return await invoke<ArtistCredit[]>("split_artist_credit", { credit: text, listed });
  } catch (err) {
    console.error("Failed to split artists:", err);
    return text.trim() ? [{ name: text.trim(), parts: [] }] : [];
  }
}

// how the artists of a new song are written. A plain list may repeat names ("A, B, B"):
// shows each once
export const cleanCredit = (text: string, listed: string[], found: ArtistCredit[]): string =>
  listed.length > 1 && text === listed.join(", ") ? found.map((a) => a.name).join(", ") : text;
