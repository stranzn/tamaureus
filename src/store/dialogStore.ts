import { createSignal, onCleanup } from "solid-js";

const [openDialogs, setOpenDialogs] = createSignal(0);

// a window is open on top of the page, so what's behind it shouldn't react
export const hasDialog = () => openDialogs() > 0;

// call in a component that's such a window
export function useDialog() {
  setOpenDialogs((n) => n + 1);
  onCleanup(() => setOpenDialogs((n) => n - 1));
}

// ── Questions and messages ──────────────────────────────────────────────
// Instead of the message boxes of the system, see components/modals/message-window.tsx. Only
// picking a file or folder still uses a window of the system

interface Message {
  title: string;
  text: string;
  confirm: string; // what the button does, ex. "Delete"
  cancel?: string; // without it there's nothing to decide
  isDanger?: boolean; // something is lost
}

export interface OpenMessage extends Message {
  answer: (confirmed: boolean) => void;
}

const [messages, setMessages] = createSignal<OpenMessage[]>([]);

// the newest one is on top, the others come back after it
export const currentMessage = (): OpenMessage | undefined => messages()[messages().length - 1];

const show = (message: Message) =>
  new Promise<boolean>((resolve) => {
    const open: OpenMessage = {
      ...message,
      answer: (confirmed) => {
        setMessages((all) => all.filter((m) => m !== open));
        resolve(confirmed);
      },
    };
    setMessages((all) => [...all, open]);
  });

// true = confirmed
export const ask = (question: Message) => show({ cancel: "Cancel", ...question });

export async function tell(title: string, text: string, confirm = "OK") {
  // ex. play was pressed again, there's no need to say it twice
  if (messages().some((m) => m.title === title && m.text === text)) return;
  await show({ title, text, confirm });
}
