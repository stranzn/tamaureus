/* @refresh reload */
import { render } from "solid-js/web";
import { mountTheme } from "./components/theme-toggle";
import App from "./App";

mountTheme();

// Linux doesn't round windows itself, see "Window corners" in index.css
if (navigator.userAgent.includes("Linux")) {
  document.documentElement.classList.add("rounds-window");
}

render(() => <App />, document.getElementById("root") as HTMLElement);
