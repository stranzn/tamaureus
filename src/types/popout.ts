// What the main window and the popout player tell each other. The main window plays the music
// and owns the queue; the popout only shows what it's told, and passes on what's pressed. It
// must never import playerStore or queueStore: a second one would also react to every event

// main window -> popout, whenever something in it changes
export interface PopoutState {
  title: string;
  artist: string;
  cover: string | null;
  isPlaying: boolean;
  time: number; // seconds
  duration: number;
  shuffle: boolean;
  repeat: "none" | "one" | "all";
  volume: number; // 0 to 100
  isMuted: boolean;
}

export interface PopoutSong {
  id: number; // its queue_item_id
  title: string;
  artist: string;
  durationMs: number;
}

// main window -> popout, whenever the queue changes
export interface PopoutQueue {
  songs: PopoutSong[]; // what's next, only the first ones of a long queue
  total: number;
}

// popout -> main window. The number is for "seek", in seconds, "volume", 0 to 100, and "jump",
// the id of a song
export type PopoutAction =
  | "toggle"
  | "next"
  | "previous"
  | "seek"
  | "shuffle"
  | "repeat"
  | "volume"
  | "mute"
  | "jump";
export type PopoutControl = [PopoutAction, number?];

export const POPOUT_STATE = "popout_state";
export const POPOUT_QUEUE = "popout_queue";
export const POPOUT_CONTROL = "popout_control";
export const POPOUT_READY = "popout_ready"; // its page is loaded and wants the state
export const POPOUT_CLOSED = "popout_closed"; // from window.rs
