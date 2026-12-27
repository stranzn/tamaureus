/* @refresh reload */
import { render } from "solid-js/web";
import { mountTheme } from "./components/theme-toggle";
import { mountZoom } from "./store/zoomStore";
import { disableBrowserKeys, hideBrowserMenu } from "./utils/context-menu";
import App from "./App";

mountTheme();
mountZoom();
hideBrowserMenu();
disableBrowserKeys();

// A file dropped on the window would open in place of the app
const ignoreFiles = (e: DragEvent) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "none";
};
window.addEventListener("dragover", ignoreFiles);
window.addEventListener("drop", ignoreFiles);

render(() => <App />, document.getElementById("root") as HTMLElement);
