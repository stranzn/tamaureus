import { savedChoice } from "./listenStore";

export const CORNERS = [
  { value: "curved", label: "Curved" },
  { value: "straight", label: "Straight" },
] as const;

export type Corner = (typeof CORNERS)[number]["value"];

// where the title bar, menu and page meet: curved goes around the page, straight runs across
// the whole window
export const [corner, setCorner] = savedChoice<Corner>("corner", CORNERS);
