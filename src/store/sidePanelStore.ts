import { createSignal, type JSX } from "solid-js";

// what a page shows on the right in place of the queue. null = the queue, if it's open.
// The page clears it when it closes
export const [sidePanel, setSidePanel] = createSignal<{ render: () => JSX.Element } | null>(null);
