export const isMac = navigator.userAgent.includes("Macintosh");
const isWindows = navigator.userAgent.includes("Windows");
export const isLinux = navigator.userAgent.includes("Linux");

// what the system calls the place for deleted files
export const TRASH = isWindows ? "Recycle Bin" : "Trash";

// the key for shortcuts, as it's called on this system
export const MOD_KEY = isMac ? "Cmd" : "Ctrl";
