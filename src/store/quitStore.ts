import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ask } from "./dialogStore";

let isAsking = false;

// Call once, when the app starts. The window doesn't close while there are unfinished downloads,
// and tells us to ask, see window.rs
export function askBeforeQuitting() {
  void listen<number>("ask_before_quitting", async ({ payload: count }) => {
    void invoke("quit_question_shown");
    if (isAsking) return; // tried again while the question is open
    isAsking = true;
    const confirmed = await ask({
      title: "Close Tamaureus?",
      text:
        count === 1
          ? "1 download isn't finished. It starts again the next time you open the Download page."
          : `${count} downloads aren't finished. They start again the next time you open the Download page.`,
      confirm: "Close anyway",
      cancel: "Keep it open",
    });
    isAsking = false;
    if (confirmed) void invoke("quit_now");
  });
}
