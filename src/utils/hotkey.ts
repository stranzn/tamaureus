import { isMac } from "./platform";

export interface Hotkey {
  keys: string; // for the system, as "Control+Alt+KeyP"
  label: string; // for the user, as "Ctrl + Alt + P"
}

// keys that don't type anything, and those of the number pad
const NAMED =
  /^(F([1-9]|1\d|2[0-4])|Arrow(Up|Down|Left|Right)|Page(Up|Down)|Home|End|Insert|Delete|Space|Numpad(\d|Add|Subtract|Multiply|Divide|Decimal))$/;

const NAMES: Record<string, string> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  PageUp: "Page Up",
  PageDown: "Page Down",
  NumpadAdd: "Num +",
  NumpadSubtract: "Num -",
  NumpadMultiply: "Num *",
  NumpadDivide: "Num /",
  NumpadDecimal: "Num .",
};

// by the number the browser has for them, with what's on the key in the US
const SIGNS: Record<number, [code: string, label: string]> = {
  186: ["Semicolon", ";"],
  187: ["Equal", "="],
  188: ["Comma", ","],
  189: ["Minus", "-"],
  190: ["Period", "."],
  191: ["Slash", "/"],
  192: ["Backquote", "`"],
  219: ["BracketLeft", "["],
  220: ["Backslash", "\\"],
  221: ["BracketRight", "]"],
  222: ["Quote", "'"],
};

// macOS goes by where a key is, and the others by what's on it. That's only the same with a US
// keyboard. `keyCode` is what's on it, `key` would also change with Alt and Shift
function readKey(e: KeyboardEvent): { code: string; label: string } | null {
  if (NAMED.test(e.code)) {
    return { code: e.code, label: NAMES[e.code] ?? e.code.replace("Numpad", "Num ") };
  }
  const isDigit = e.keyCode >= 48 && e.keyCode <= 57;
  const isLetter = e.keyCode >= 65 && e.keyCode <= 90;
  if (isDigit || isLetter) {
    const label = String.fromCharCode(e.keyCode);
    return { code: isMac ? e.code : `${isDigit ? "Digit" : "Key"}${label}`, label };
  }
  const sign = SIGNS[e.keyCode];
  return sign ? { code: isMac ? e.code : sign[0], label: sign[1] } : null;
}

// [held, for the system, for the user]
const modifiers = (e: KeyboardEvent): [boolean, string, string][] => [
  [e.ctrlKey, "Control", "Ctrl"],
  [e.altKey, "Alt", isMac ? "Option" : "Alt"],
  [e.shiftKey, "Shift", "Shift"],
  [e.metaKey, "Super", isMac ? "Cmd" : "Win"],
];

// the ones that are held down so far, as "Ctrl + Alt"
export const heldModifiers = (e: KeyboardEvent) =>
  modifiers(e)
    .filter(([held]) => held)
    .map(([, , label]) => label)
    .join(" + ");

export const isModifier = (e: KeyboardEvent) =>
  ["Control", "Alt", "AltGraph", "Shift", "Meta", "OS", "Super"].includes(e.key);

const MODIFIERS = isMac ? "Cmd, Ctrl or Option" : "Ctrl or Alt";

// shown while the keys are pressed
export const HOTKEY_HELP = `${MODIFIERS} with another key, or just an F-key or number pad key. Esc cancels`;

// The hotkey that was pressed, or why it can't be one
export function readHotkey(e: KeyboardEvent): Hotkey | string {
  // Windows and Linux keep these for themselves
  if (e.metaKey && !isMac) return "Use Ctrl or Alt instead of the Windows key";

  // then they're the arrows, Home and so on
  if (/^Numpad(\d|Decimal)$/.test(e.code) && e.keyCode < 96) {
    return e.shiftKey ? "The number pad doesn't work with Shift" : "Turn on Num Lock first";
  }

  const key = readKey(e);
  if (!key) return "That key can't be used, try another one";

  // No other app gets these keys anymore, so nobody could type an N, or with Shift a capital one.
  // What's on the number pad is also elsewhere on the keyboard
  const worksAlone = /^(F\d|Numpad)/.test(key.code);
  if (!worksAlone && !e.ctrlKey && !e.altKey && !e.metaKey) {
    return `${key.label} needs ${MODIFIERS} with it, or you couldn't use it anywhere else`;
  }

  const held = modifiers(e).filter(([held]) => held);
  return {
    keys: [...held.map(([, name]) => name), key.code].join("+"),
    label: [...held.map(([, , label]) => label), key.label].join(" + "),
  };
}
