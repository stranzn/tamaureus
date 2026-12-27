import { convertFileSrc } from "@tauri-apps/api/core";

// The address of a cover in the library. The backend only sends which one it is, and the
// picture is loaded once it's shown, see covers.rs
export const coverUrl = (cover: string | null | undefined): string | null =>
  cover ? convertFileSrc(cover, "cover") : null;

const urls = new Map<string, string>();

// A picture that isn't in the library as a short address for an <img>. Putting the base64 text itself
// in the page (data:image/...) makes the browser decode it again every time the picture is
// shown, which freezes pages with many or large covers.
// The same picture always gets the same address, and keeps it until the app is closed
export function imageUrl(base64: string, mime?: string | null): string {
  let url = urls.get(base64);
  if (!url) {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    url = URL.createObjectURL(new Blob([bytes], { type: mime || "image/jpeg" }));
    urls.set(base64, url);
  }
  return url;
}
