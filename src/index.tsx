/* @refresh reload */
import { render } from "solid-js/web";
import { mountTheme } from "./components/theme-toggle";
import { mountFullscreen } from "./store/fullscreenStore";
import { mountZoom } from "./store/zoomStore";
import { disableBrowserKeys, hideBrowserMenu, ignoreDroppedFiles } from "./utils/context-menu";
import App from "./App";

mountTheme();
mountZoom();
mountFullscreen();
hideBrowserMenu();
disableBrowserKeys();
ignoreDroppedFiles();

render(() => <App />, document.getElementById("root") as HTMLElement);
