import { createSignal } from "solid-js";

// The settings of the popout player. Only its own window uses them

function savedSwitch(key: string, initial: boolean) {
  const saved = localStorage.getItem(key);
  const [isOn, setIsOn] = createSignal(saved === null ? initial : saved === "true");
  const toggle = () => localStorage.setItem(key, String(setIsOn((on) => !on)));
  return [isOn, toggle] as const;
}

// behind the player: the blurred cover, or only the colour of the theme
export const [blurredCover, toggleBlurredCover] = savedSwitch("popout-blurred-cover", true);

// what's next, while the window has room for it
export const [showQueue, toggleShowQueue] = savedSwitch("popout-queue", false);
