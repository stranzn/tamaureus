import { wheelColor } from "../../utils/color";

const STEP = 5; // for an arrow key

// The hue goes around it, and it's paler towards the middle
const WHEEL =
  "radial-gradient(closest-side, #fff, transparent), conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)";

export default function ColorWheel(props: {
  hue: number; // degrees
  saturation: number; // 0-100
  shade: number; // 0-100, the whole wheel gets darker
  color?: string; // what the marker shows, when that's not the place it's at
  onChange: (color: { hue: number; saturation: number }) => void;
}) {
  let wheel!: HTMLDivElement;

  const pick = (e: PointerEvent) => {
    const box = wheel.getBoundingClientRect();
    const x = e.clientX - box.left - box.width / 2;
    const y = e.clientY - box.top - box.height / 2;
    const degrees = (Math.atan2(y, x) * 180) / Math.PI + 90; // 0 is at the top
    props.onChange({
      hue: Math.round(degrees + 360) % 360,
      // outside of it is as far as it goes
      saturation: Math.round(Math.min(1, Math.hypot(x, y) / (box.width / 2)) * 100),
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const turn = { ArrowRight: STEP, ArrowLeft: -STEP }[e.key];
    const outwards = { ArrowUp: STEP, ArrowDown: -STEP }[e.key];
    if (turn === undefined && outwards === undefined) return;
    e.preventDefault();
    props.onChange({
      hue: (props.hue + (turn ?? 0) + 360) % 360,
      saturation: Math.min(100, Math.max(0, props.saturation + (outwards ?? 0))),
    });
  };

  const angle = () => ((props.hue - 90) * Math.PI) / 180;
  const place = (part: number) => `${50 + (part * props.saturation) / 2}%`;

  return (
    <div
      ref={wheel}
      role="slider"
      tabIndex={0}
      aria-label="Colour, left and right for the hue, up and down for how strong it is"
      aria-valuemin={0}
      aria-valuemax={359}
      aria-valuenow={props.hue}
      aria-valuetext={`Hue ${props.hue}, strength ${props.saturation}%`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        wheel.setPointerCapture(e.pointerId);
        pick(e);
      }}
      onPointerMove={(e) => wheel.hasPointerCapture(e.pointerId) && pick(e)}
      onKeyDown={onKeyDown}
      class="relative mx-auto size-36 shrink-0 cursor-crosshair touch-none rounded-full select-none
        focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ background: WHEEL }}
    >
      <div
        class="pointer-events-none absolute inset-0 rounded-full"
        style={{ background: "#000", opacity: props.shade / 100 }}
      />
      {/* white with a dark line around it, to be seen on every colour */}
      <div
        class="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2"
        style={{
          left: place(Math.cos(angle())),
          top: place(Math.sin(angle())),
          background: props.color ?? wheelColor(props.hue, props.saturation, props.shade),
          "border-color": "#fff",
          "box-shadow": "0 0 0 1px rgb(0 0 0 / 0.5)",
        }}
      />
    </div>
  );
}
