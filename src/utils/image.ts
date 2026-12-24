const urls = new Map<string, string>();

// A picture from the backend as a short address for an <img>. Putting the base64 text itself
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
