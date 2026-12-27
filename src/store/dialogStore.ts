import { createSignal, onCleanup } from "solid-js";

const [openDialogs, setOpenDialogs] = createSignal(0);

// a window is open on top of the page, so what's behind it shouldn't react
export const hasDialog = () => openDialogs() > 0;

// call in a component that's such a window
export function useDialog() {
  setOpenDialogs((n) => n + 1);
  onCleanup(() => setOpenDialogs((n) => n - 1));
}
