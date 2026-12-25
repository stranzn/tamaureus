/* @refresh reload */
import { render } from "solid-js/web";
import { mountTheme } from "./components/theme-toggle";
import { mountZoom } from "./store/zoomStore";
import App from "./App";

mountTheme();
mountZoom();

// Linux doesn't round windows itself, see "Window corners" in index.css
if (navigator.userAgent.includes("Linux")) {
  document.documentElement.classList.add("rounds-window");
}

// A file dropped on the window would open in place of the app
const ignoreFiles = (e: DragEvent) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "none";
};
window.addEventListener("dragover", ignoreFiles);
window.addEventListener("drop", ignoreFiles);

render(() => <App />, document.getElementById("root") as HTMLElement);
