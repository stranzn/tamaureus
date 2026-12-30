// The default cover, for a song, album or playlist without one. The same note as in
// default-cover.png, but drawn in the colours of the theme, as that one is only for dark ones.
// It has more room on the right, as its heavier side is there: in the middle it looks off
export default function NoCover() {
  return (
    <svg
      viewBox="0 0 1600 1600"
      fill="currentColor"
      class="block size-full bg-art text-ink-muted"
      aria-hidden="true"
    >
      <path d="M617 530a27 27 0 0 1 21-26l416-103a27 27 0 0 1 34 26v513h-54V617L671 708v387h-54z" />
      <ellipse cx="539.5" cy="1095" rx="131.5" ry="105" />
      <ellipse cx="956.5" cy="939" rx="131.5" ry="105" />
    </svg>
  );
}
