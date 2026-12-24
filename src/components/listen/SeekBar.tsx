import { Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { playerStore } from "../../store/playerStore";
import { waveformStore } from "../../store/waveformStore";
import { formatDuration } from "../../utils/format";

const time = (seconds: number) => formatDuration(seconds * 1000);

const HEIGHT = 44; // px, h-11
const BAR = 3;
const GAP = 2;
const MIN_BAR = 3; // silence is still a visible bar

// The bars as a shape to cut the seek bar into, as many as fit the width
function barsPath(peaks: number[], width: number) {
  const count = Math.min(peaks.length, Math.floor((width + GAP) / (BAR + GAP)));
  const volumes = Array.from({ length: count }, (_, i) => {
    const part = peaks.slice(
      Math.floor((i * peaks.length) / count),
      Math.floor(((i + 1) * peaks.length) / count),
    );
    return part.reduce((sum, peak) => sum + peak, 0) / part.length;
  });
  const loudest = Math.max(1, ...volumes);
  // most of a modern song is about as loud as its loudest part, which would be a flat block.
  // The power brings its middle bar down to half the height, as far as that's reasonable
  const middle = [...volumes].sort((a, b) => a - b)[Math.floor(count / 2)] / loudest;
  const power = middle > 0.5 ? Math.min(3, Math.log(0.5) / Math.log(Math.min(0.99, middle))) : 1;
  const step = (width - BAR) / Math.max(1, count - 1); // the last bar ends at the edge
  return volumes
    .map((volume, i) => {
      const height = Math.max(MIN_BAR, Math.round((volume / loudest) ** power * HEIGHT));
      return `M${(i * step).toFixed(1)} ${HEIGHT}v-${height}h${BAR}v${height}z`;
    })
    .join("");
}

// seconds; Shift makes the arrows jump further
const KEY_STEPS: Record<string, number> = {
  ArrowRight: 10,
  ArrowUp: 10,
  ArrowLeft: -10,
  ArrowDown: -10,
  PageUp: 30,
  PageDown: -30,
};

// The large seek bar of the Listen page: the song's waveform, or a plain line until there is
// one. Hovering shows the time a click would go to
export default function SeekBar(props: { title: string }) {
  const { duration, displayTime, isPlaying, isDragging, setIsDragging, previewSeek, commitSeek, seek } =
    playerStore;

  let bar!: HTMLDivElement;
  const [hovered, setHovered] = createSignal<number | null>(null); // 0-1

  const [width, setWidth] = createSignal(0);
  onMount(() => {
    const observer = new ResizeObserver(() => setWidth(bar.clientWidth));
    observer.observe(bar);
    onCleanup(() => observer.disconnect());
  });

  const bars = createMemo(() => {
    const peaks = waveformStore.currentPeaks();
    return peaks && width() > 0 ? barsPath(peaks, width()) : null;
  });

  const progress = () => (duration() > 0 ? Math.min(1, displayTime() / duration()) : 0);
  const percent = (ratio: number) => `${ratio * 100}%`;

  const ratioAt = (e: PointerEvent) => {
    const box = bar.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || duration() <= 0) return;
    bar.setPointerCapture(e.pointerId); // keeps following the mouse outside the bar
    setIsDragging(true);
    previewSeek(ratioAt(e) * duration());
  };

  const onPointerMove = (e: PointerEvent) => {
    const ratio = ratioAt(e);
    setHovered(ratio);
    if (isDragging() && bar.hasPointerCapture(e.pointerId)) previewSeek(ratio * duration());
  };

  // released, or cancelled by the system: either way the drag ends where it is
  const onLostCapture = () => {
    if (isDragging()) commitSeek(displayTime());
  };

  const onKeyDown = (e: KeyboardEvent) => {
    let to: number;
    if (e.key in KEY_STEPS) to = displayTime() + KEY_STEPS[e.key] * (e.shiftKey ? 3 : 1);
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = duration();
    else return;
    e.preventDefault(); // these also scroll
    seek(Math.min(duration(), Math.max(0, to)));
  };

  return (
    <div>
      <div
        ref={bar}
        role="slider"
        tabIndex={0}
        aria-label={`Seek in ${props.title}`}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration())}
        aria-valuenow={Math.round(displayTime())}
        aria-valuetext={`${time(displayTime())} of ${time(duration())}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHovered(null)}
        onLostPointerCapture={onLostCapture}
        onKeyDown={onKeyDown}
        class="relative mb-1.5 flex h-11 cursor-pointer touch-none select-none items-center rounded-md"
      >
        <div
          class="relative w-full overflow-hidden bg-ink/25"
          classList={{ "h-2 rounded-full": !bars(), "h-full": !!bars() }}
          style={{ "clip-path": bars() ? `path("${bars()}")` : undefined }}
        >
          <Show when={hovered()}>
            {(ratio) => (
              <div class="absolute inset-y-0 left-0 bg-ink/20" style={{ width: percent(ratio()) }} />
            )}
          </Show>
          <div
            class="absolute inset-y-0 left-0 bg-playing transition-opacity"
            classList={{ "opacity-60": !isPlaying() }}
            style={{ width: percent(progress()) }}
          />
        </div>

        <Show when={duration() > 0 && hovered() !== null}>
          <span
            class="pointer-events-none absolute bottom-full -translate-x-1/2 rounded-md border border-line
              bg-panel px-1.5 py-0.5 text-xs font-medium tabular-nums text-ink"
            style={{ left: `clamp(1.25rem, ${percent(hovered()!)}, calc(100% - 1.25rem))` }}
          >
            {time(hovered()! * duration())}
          </span>
        </Show>
      </div>

      <div class="flex justify-between text-xs tabular-nums text-ink/80">
        <span>
          <span class="font-medium text-ink">{time(displayTime())}</span>
          <Show when={!isPlaying()}>
            <span class="ml-2">Paused</span>
          </Show>
        </span>
        <span>{time(duration())}</span>
      </div>
    </div>
  );
}
