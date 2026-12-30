/* @refresh reload */
// The page of the popout player, a window of its own. See types/popout.ts
import { render } from "solid-js/web";
import { mountTheme } from "./store/themeStore";
import { disableBrowserKeys, hideBrowserMenu, ignoreDroppedFiles } from "./utils/context-menu";
import PopoutPlayer from "./components/popout-player";
import "./layouts/index.css";

mountTheme({ isPopout: true });
hideBrowserMenu();
disableBrowserKeys();
ignoreDroppedFiles();

render(() => <PopoutPlayer />, document.getElementById("root") as HTMLElement);
