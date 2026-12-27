import { createSignal } from "solid-js";

// whether downloads are waiting for the user, for the menu. Apart from the download store, as
// that looks for yt-dlp and its updates as soon as it's loaded
export const [downloadsWaiting, setDownloadsWaiting] = createSignal(
  localStorage.getItem("unfinishedDownloads") === "true", // from before the app was closed
);
