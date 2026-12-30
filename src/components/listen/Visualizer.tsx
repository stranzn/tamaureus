import { createEffect, createMemo, onCleanup, onMount } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import { playerStore } from "../../store/playerStore";
import { queueStore } from "../../store/queueStore";
import { RANGES, visualizer } from "../../store/visualizerStore";
import { coverTones, readableTones, wheelColor } from "../../utils/color";
import { countFor, dim, draw, type Scene } from "../../utils/draw-visualizer";
import { coverUrl } from "../../utils/image";
import { bands, spectrum, wave } from "../../utils/sound";

const APPEAR = 0.25; // seconds to come and go when the song starts and pauses
const RISE = 0.01; // a beat should be there right away, smoothness is about going down

// how far to go towards a new value in this time, the same at any number of frames per second
const share = (elapsed: number, time: number) => 1 - Math.exp(-elapsed / time);

// Shows the sound that's playing, between the blurred cover and the page
export default function Visualizer(props: {
  cover: () => HTMLElement | undefined;
  details: () => HTMLElement | undefined; // the text about the song
}) {
  let canvas!: HTMLCanvasElement;
  let frame = 0;
  let last = 0; // time of the last frame
  let presence = 0; // 0-1, how visible it is
  let peak = 0.6; // the highest of the last moments: a quiet song also gets high bars
  let heights = new Float32Array(0);
  let flow = 0; // seconds that a ribbon has moved, faster when it's loud
  let colors: ReturnType<typeof readColors> | null = null;
  let tones: Awaited<ReturnType<typeof coverTones>> = null; // of the cover, null without one

  let sound: { rate: number; samples: Float32Array } | null = null;
  let isAsking = false;

  // one at a time, so it can't pile up on a slow computer
  const ask = async () => {
    if (isAsking) return;
    isAsking = true;
    try {
      const data = new Float32Array(await invoke<ArrayBuffer>("get_sound"));
      sound = { rate: data[0], samples: data.subarray(1) };
    } catch (e) {
      console.error("Reading the sound failed:", e);
      sound = null;
    } finally {
      isAsking = false;
    }
  };

  const readColors = () => {
    const style = getComputedStyle(canvas);
    const isDark = style.colorScheme.includes("dark");
    return {
      cover: tones && readableTones(tones, isDark),
      theme: style.getPropertyValue("--background-color-playing").trim(),
      accent: style.getPropertyValue("--background-color-accent").trim(),
      text: style.getPropertyValue("--color-ink").trim(),
      // brighter than the rest on a dark theme, and a deeper gold on a light one
      highlight: style
        .getPropertyValue(isDark ? "--color-ink" : "--color-accent")
        .trim(),
    };
  };

  // what the sound looks like now, before smoothing
  const measure = (count: number): Float32Array => {
    if (!sound) return new Float32Array(count);
    const { rate, samples } = sound;
    const { style, position, order, range } = visualizer;

    if (style === "wave") {
      const values = wave(samples, count);
      if (position === "circle") {
        // the end has to meet the start
        const seam = Math.ceil(count / 8);
        for (let i = 0; i < seam; i++) {
          const at = count - seam + i;
          values[at] += (values[0] - values[at]) * ((i + 1) / seam);
        }
      }
      return values;
    }

    const { from, to } = RANGES.find((r) => r.value === range)!;
    // a circle has no end for the high ones: they're at the bottom, with the low ones on top
    const isCircle = position === "circle";
    if (!isCircle && order === "rising") return bands(spectrum(samples), rate, from, to, count);
    const half = bands(spectrum(samples), rate, from, to, Math.ceil(count / 2));
    return Float32Array.from({ length: count }, (_, i) => {
      const fromStart = Math.min(i, count - 1 - i);
      return half[isCircle ? fromStart : half.length - 1 - fromStart];
    });
  };

  const update = (count: number, elapsed: number) => {
    const next = measure(count);
    const highest = next.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    const least = visualizer.style === "wave" ? 0.15 : 0.5; // silence isn't made larger
    peak = Math.max(least, highest, peak + (least - peak) * share(elapsed, 6));

    if (heights.length !== count) heights = new Float32Array(count);
    const smoothness = visualizer.smoothness / 100;
    const isWave = visualizer.style === "wave";
    const fall = share(elapsed, isWave ? 0.005 + smoothness * 0.12 : 0.03 + smoothness ** 1.5 * 0.7);
    const rise = share(elapsed, RISE + smoothness * 0.03);
    for (let i = 0; i < count; i++) {
      const value = next[i] / peak;
      heights[i] += (value - heights[i]) * (!isWave && value > heights[i] ? rise : fall);
    }
  };

  const render = (now: number) => {
    frame = 0;
    const elapsed = Math.min(0.1, (now - last) / 1000);
    last = now;
    const isPlaying = playerStore.isPlaying();
    if (isPlaying) void ask();

    const ctx = canvas.getContext("2d")!;
    // here, as changing its size clears it: the page grows and shrinks with focus mode
    const ratio = Math.min(2, window.devicePixelRatio);
    const box = canvas.getBoundingClientRect();
    const [width, height] = [Math.round(box.width * ratio), Math.round(box.height * ratio)];
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, box.width, box.height);

    presence += ((isPlaying ? 1 : 0) - presence) * share(elapsed, APPEAR);
    if (!isPlaying && presence < 0.01) {
      presence = 0;
      heights.fill(0);
      sound = null;
      return; // starts again with the song
    }

    const cover = props.cover()?.getBoundingClientRect();
    const scene: Scene = {
      width: box.width,
      height: box.height,
      ratio,
      cover: cover
        ? {
            x: cover.left - box.left + cover.width / 2,
            y: cover.top - box.top + cover.height / 2,
            size: cover.width,
          }
        : { x: box.width / 2, y: box.height / 2, size: box.height / 2 },
    };

    const count = countFor(visualizer, scene);
    if (isPlaying || heights.length !== count) update(count, elapsed);

    colors ??= readColors();
    const { cover: ofCover, theme, accent, text, highlight } = colors;
    const { color, hue, saturation, shade } = visualizer;
    const average = heights.reduce((sum, height) => sum + Math.abs(height), 0) / heights.length;
    flow += elapsed * (0.6 + average * 1.8);
    // the ribbons have both colours of the theme, where it has two
    const first = visualizer.style === "ribbon" ? accent : theme;
    ctx.globalAlpha = (0.1 + (visualizer.strength / 100) * 0.9) * presence;
    const custom = wheelColor(hue, saturation, shade);
    const pairs: Record<typeof color, [string, string]> = {
      theme: [first, theme],
      text: [text, text],
      fade: [first, text],
      cover: ofCover ?? [first, theme],
      custom: [custom, custom],
    };
    // the gold of a light theme doesn't go with every colour
    const isOwn = color === "custom" || (color === "cover" && ofCover);
    draw(ctx, scene, visualizer, heights, pairs[color], isOwn ? text : highlight, flow);
    const details = props.details()?.getBoundingClientRect();
    if (details) {
      const { width, height } = details;
      dim(ctx, { x: details.left - box.left, y: details.top - box.top, width, height }, scene, visualizer.style);
    }
    schedule();
  };

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(render);
  };

  createEffect(() => {
    if (!playerStore.isPlaying()) return;
    last = performance.now();
    schedule();
  });

  // the same for songs with the same cover
  const coverAddress = createMemo(() =>
    visualizer.color === "cover" ? coverUrl(queueStore.currentTrack()?.cover) : null,
  );
  createEffect(() => {
    const url = coverAddress();
    let isCurrent = true;
    onCleanup(() => (isCurrent = false));
    // the colours of the cover before stay until these are there
    void (url ? coverTones(url) : Promise.resolve(null)).then((found) => {
      if (!isCurrent) return;
      tones = found;
      colors = null;
    });
  });

  onMount(() => {
    // a theme is a class on the page, or its style for one the user made, see themeStore.ts
    const observer = new MutationObserver(() => (colors = null));
    observer.observe(document.documentElement, { attributeFilter: ["class", "style"] });
    onCleanup(() => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    });
  });

  return (
    // stays in place when the page scrolls
    <div class="pointer-events-none sticky top-0 h-0" aria-hidden="true">
      <canvas ref={canvas} class="absolute top-0 left-0 h-[100cqh] w-full" />
    </div>
  );
}
