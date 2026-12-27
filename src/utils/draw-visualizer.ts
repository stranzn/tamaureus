import type { VisualizerSettings } from "../store/visualizerStore";

export interface Scene {
  width: number;
  height: number;
  ratio: number; // pixels of the screen per px
  cover: { x: number; y: number; size: number }; // its middle
}

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Point = [number, number];

// What the bars stand on. `at` is the point at a place along it (0-1), and this many px out
interface Track {
  length: number;
  closed: boolean; // the end is the start again
  reach: (along: number) => number; // px, a full bar
  at: (along: number, out: number) => Point;
  gradient: (ctx: CanvasRenderingContext2D) => CanvasGradient;
  // what the bars stand on, as they're drawn without `at`
  base: { y: number; direction: 1 | -1 } | { x: number; y: number; radius: number };
}

// how far the colours of a circle go, in full bars: there's no room for those on the sides
const RING_GRADIENT = 0.6;
const EDGE = 8; // px that a circle stays away from the edges of the page

function straight(scene: Scene, y: number, direction: 1 | -1, reach: number): Track {
  return {
    length: scene.width,
    closed: false,
    reach: () => reach,
    at: (along, out) => [along * scene.width, y + direction * out],
    gradient: (ctx) => ctx.createLinearGradient(0, y, 0, y + direction * reach),
    base: { y, direction },
  };
}

// just behind the edges of the cover, so there's never a gap between the two
const radiusOf = (scene: Scene) => scene.cover.size * 0.48;

function circle(scene: Scene, reach: number): Track {
  const { x, y, size } = scene.cover;
  const radius = radiusOf(scene);
  const angleOf = (along: number) => (along - 0.25) * 2 * Math.PI; // starts at the top
  // the closest edge on either side counts for both, so it stays symmetrical
  const roomX = Math.min(x, scene.width - x) - EDGE;
  const roomY = Math.min(y, scene.height - y) - EDGE;
  return {
    length: 2 * Math.PI * radius,
    closed: true,
    reach: (along) => {
      const angle = angleOf(along);
      const toEdge = Math.min(
        roomX / Math.max(1e-6, Math.abs(Math.cos(angle))),
        roomY / Math.max(1e-6, Math.abs(Math.sin(angle))),
      );
      return Math.max(size * 0.03, Math.min(reach, toEdge - radius));
    },
    at: (along, out) => {
      const angle = angleOf(along);
      return [x + Math.cos(angle) * (radius + out), y + Math.sin(angle) * (radius + out)];
    },
    gradient: (ctx) => ctx.createRadialGradient(x, y, radius, x, y, radius + reach * RING_GRADIENT),
    base: { x, y, radius },
  };
}

function tracks(scene: Scene, settings: VisualizerSettings): Track[] {
  const { width, height, cover } = scene;
  const size = 0.1 + (settings.height / 100) * 0.9;
  switch (settings.position) {
    case "bottom":
      return [straight(scene, height, -1, height * 0.8 * size)];
    case "top":
      return [straight(scene, 0, 1, height * 0.8 * size)];
    case "mirror":
      return [
        straight(scene, height, -1, height * 0.48 * size),
        straight(scene, 0, 1, height * 0.48 * size),
      ];
    case "middle":
      if (settings.style === "wave" || settings.style === "ribbon") {
        // goes up and down by itself, so only one, as high as both together
        const reach = height * 0.96 * size;
        return [straight(scene, (height + reach) / 2, -1, reach)];
      }
      return [
        straight(scene, height / 2, -1, height * 0.48 * size),
        straight(scene, height / 2, 1, height * 0.48 * size),
      ];
    case "circle":
      return [circle(scene, Math.min(width, height, cover.size * 1.6) * 0.5 * size)];
    case "none":
      return [];
  }
}

// from one bar to the next, in whole pixels of the screen as thin bars would be blurry in between
function stepOf({ detail, style, position }: VisualizerSettings, { ratio }: Scene) {
  // blocks around a circle are drawn one by one, and turn into a blur when they're smaller
  const least = style === "blocks" && position === "circle" ? 5 : 3;
  return Math.max(2, Math.round(Math.max(least, 3 * 8 ** (1 - detail / 100)) * ratio));
}

// how many heights there are to draw. A line needs fewer bends than there's room for bars
export function countFor(settings: VisualizerSettings, scene: Scene) {
  const { detail, style, position } = settings;
  if (style === "ribbon") return RIBBON_PARTS;
  if (style === "wave") return 40 + Math.round(detail * 1.5);
  if (style === "line" || style === "hills") return 10 + Math.round(detail * 0.5);
  const length = position === "circle" ? 2 * Math.PI * radiusOf(scene) : scene.width;
  return Math.max(8, Math.floor((length * scene.ratio) / stepOf(settings, scene)));
}

// a smooth line through all points
function curve(ctx: CanvasRenderingContext2D, points: Point[], closed: boolean) {
  const n = points.length;
  const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (closed) {
    ctx.moveTo(...middle(points[n - 1], points[0]));
    for (let i = 0; i < n; i++) {
      ctx.quadraticCurveTo(...points[i], ...middle(points[i], points[(i + 1) % n]));
    }
    ctx.closePath();
    return;
  }
  ctx.moveTo(...points[0]);
  for (let i = 1; i < n - 1; i++) {
    ctx.quadraticCurveTo(...points[i], ...middle(points[i], points[i + 1]));
  }
  ctx.lineTo(...points[n - 1]);
}

// a colour of the theme with some transparency
function faded(ctx: CanvasRenderingContext2D, color: string, alpha: number) {
  ctx.fillStyle = color; // reads back as #rrggbb, however the theme writes it
  return `${ctx.fillStyle}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
}

// the colours between two colours, 0-1
function mixer(ctx: CanvasRenderingContext2D, colors: [string, string]) {
  const [from, to] = colors.map((color) => {
    ctx.fillStyle = color; // reads back as #rrggbb, however the theme writes it
    const hex = ctx.fillStyle as string;
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  });
  return (share: number) =>
    `rgb(${from.map((c, i) => Math.round(c + (to[i] - c) * share)).join(" ")})`;
}

// how solid a bar is at its bottom. The louder, the brighter: it's solid from FULL on
const BASE = 0.3;
const FULL = 0.65;

const LEVELS = { bars: 20, blocks: 12 };

// Bars and blocks. There can be hundreds, 60 times a second, so they're plain rectangles: a line
// or a gradient for each takes many times as long. Instead they get brighter in steps, like the
// lights of a level meter. Everything here is in pixels of the screen
function drawBars(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  settings: VisualizerSettings,
  heights: Float32Array,
  colors: [string, string],
) {
  const { ratio, cover } = scene;
  const isBlocks = settings.style === "blocks";
  const alpha = ctx.globalAlpha;
  const mixed = mixer(ctx, colors);
  const count = heights.length;
  ctx.save();

  for (const track of tracks(scene, settings)) {
    const { base } = track;
    const isRing = "radius" in base;
    const length = Math.round(track.length * ratio);
    const step = isRing ? length / count : stepOf(settings, scene);
    const width = Math.max(1, Math.round(step * (0.15 + (settings.thickness / 100) * 0.85)));

    // a block and the gap above it
    const block = Math.round(Math.min(12 * ratio, Math.max((isRing ? 4 : 3) * ratio, width * 0.6)));
    const gap = Math.max(1, Math.round(Math.max(2 * ratio, block * 0.4)));
    const pitch = block + gap;

    const full = Math.max(...[0, 0.125, 0.25].map((along) => track.reach(along))) * ratio;
    const bright = full * (isRing ? 1 : FULL);
    // whole blocks, so none has two colours
    const level = isBlocks
      ? pitch * Math.max(1, Math.round(bright / LEVELS.blocks / pitch))
      : Math.max(2, Math.round(bright / LEVELS.bars));

    let highest = 0;
    const tops = Array.from(heights, (height, i) => {
      const top = height * track.reach((i + 0.5) / count) * ratio;
      // a block is on or off
      const size = isBlocks ? Math.max(1, Math.round(top / pitch)) * pitch - gap : Math.round(top);
      const visible = Math.max(Math.round(2 * ratio), size);
      highest = Math.max(highest, visible);
      return visible;
    });

    // what the cover hides isn't drawn: most of a circle
    const starts = isRing
      ? tops.map((_, i) => {
          const angle = ((i + 0.5) / count - 0.25) * 2 * Math.PI;
          const side = Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle)));
          const hidden = (cover.size / 2 / side - base.radius - 3) * ratio;
          return Math.max(0, isBlocks ? Math.floor(hidden / pitch) * pitch : Math.floor(hidden));
        })
      : null;
    const left = Math.round((length - count * step) / 2 + (step - width) / 2);
    const bottom = Math.round(base.y * ratio);

    for (let from = 0; from < highest; from += level) {
      const share = Math.min(1, (from + level / 2) / bright);
      ctx.fillStyle = mixed(share);
      ctx.globalAlpha = alpha * (BASE + (1 - BASE) * share);
      // the last one goes on to the top
      const to = share === 1 ? Infinity : from + level;
      for (let i = 0; i < count; i++) {
        const start = starts ? Math.max(from, starts[i]) : from;
        const end = Math.min(tops[i], to);
        if (end <= start) continue;
        if (!isRing) {
          const y = base.direction === 1 ? bottom + start : bottom - end;
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.fillRect(left + i * step, y, width, end - start);
          continue;
        }
        const angle = ((i + 0.5) / count - 0.25) * 2 * Math.PI;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        ctx.setTransform(cos, sin, -sin, cos, base.x * ratio, base.y * ratio);
        const inner = base.radius * ratio;
        if (!isBlocks) ctx.fillRect(inner + start, -width / 2, end - start, width);
        else for (let at = start; at < end; at += pitch) ctx.fillRect(inner + at, -width / 2, block, width);
      }
      if (share === 1) break;
    }

    // the gaps between straight blocks are in rows, so they're taken out of all bars at once
    if (isBlocks && !isRing) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (let at = block; at < highest; at += pitch) {
        ctx.clearRect(0, base.direction === 1 ? bottom + at : bottom - at - gap, length, gap);
      }
    }
  }
  ctx.restore();
}

// where the middle of something that goes up and down is, and how far it goes. Around a circle
// it's close to the cover, or that would float in the middle of an empty ring
const swing = (track: Track, value: number) =>
  track.closed ? 0.12 + value * 0.7 : 0.5 + value * 0.5;

const RIBBON_PARTS = 12; // how many heights a ribbon follows: only its large bends

// Each ribbon is a sheet of strands between two curves. The strands meet where the curves
// cross, which is what makes it look twisted. Bends: of both curves, whole ones as they have to
// fit around a circle. Speed: bends per second
const RIBBONS = [
  { bends: [3, 5], speed: [0.05, -0.04], start: [0, 0.3], height: 0.75, alpha: 0.5 },
  { bends: [4, 3], speed: [-0.06, 0.05], start: [0.4, 0.1], height: 0.85, alpha: 0.7 },
  { bends: [5, 4], speed: [0.07, 0.04], start: [0.75, 0.5], height: 1, alpha: 1 },
];

// [width, how solid]: wide faint lines under the outer strands look like light around them.
// A real blur, and light that adds up where strands cross, are both far too slow
const GLOW = [
  [11, 0.07],
  [5, 0.12],
];

function drawRibbons(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  settings: VisualizerSettings,
  heights: Float32Array,
  colors: [string, string],
  highlight: string,
  time: number,
) {
  const all = tracks(scene, settings);
  // two of them would take twice as long
  const strands = 6 + Math.round((settings.detail * 0.14) / Math.sqrt(all.length));
  const alpha = ctx.globalAlpha;
  const mixed = mixer(ctx, colors);
  const [inner, outer] = [mixer(ctx, [colors[0], highlight]), mixer(ctx, [colors[1], highlight])];

  ctx.save();
  ctx.setLineDash([]);
  // 1px at the default, and only wider far above it: that's several times slower
  const lineWidth = (settings.thickness <= 75 ? 1 : 1 + (settings.thickness - 75) / 40) / scene.ratio;
  const faintness = Math.min(1, 0.45 + settings.thickness / 95);

  for (const track of all) {
    const points = Math.min(120, Math.max(60, Math.round(track.length / 14)));
    const alongOf = (i: number) => (track.closed ? i / points : i / (points - 1));

    // the height at every point, going smoothly from one part to the next
    const n = heights.length;
    const loudness = Array.from({ length: points }, (_, i) => {
      const at = alongOf(i) * (track.closed ? n : n - 1);
      const part = Math.floor(at);
      const next = track.closed ? (part + 1) % n : Math.min(part + 1, n - 1);
      const blend = 0.5 - 0.5 * Math.cos((at - part) * Math.PI);
      const height = heights[part] * (1 - blend) + heights[next] * blend;
      // it comes to a point at both ends
      const taper = track.closed ? 1 : Math.sin(alongOf(i) * Math.PI) ** 0.8;
      return (0.04 + height * 0.96) * taper;
    });

    RIBBONS.forEach((ribbon, r) => {
      const [a, b] = [0, 1].map((side) =>
        loudness.map((height, i) => {
          const turns = alongOf(i) * ribbon.bends[side] + ribbon.start[side] + time * ribbon.speed[side];
          return Math.sin(turns * 2 * Math.PI) * height * ribbon.height;
        }),
      );
      for (let strand = 0; strand < strands; strand++) {
        const across = strand / (strands - 1);
        // the first ribbon has the one colour, the last the other, and they shift a bit inside
        const mix = Math.min(1, Math.max(0, r / (RIBBONS.length - 1) + (across - 0.5) * 0.5));
        const isEdge = strand === 0 || strand === strands - 1;
        const line = a.map((value, i): Point => {
          const along = alongOf(i);
          return track.at(along, swing(track, value + (b[i] - value) * across) * track.reach(along));
        });
        // each on its own: they only add up where they cross when they're separate
        ctx.strokeStyle = mixed(mix);
        ctx.beginPath();
        curve(ctx, line, track.closed);
        // not on the one at the back, a wide line costs as much as ten strands
        if (isEdge && r > 0) {
          for (const [width, solid] of GLOW) {
            ctx.lineWidth = width;
            ctx.globalAlpha = alpha * ribbon.alpha * solid;
            ctx.stroke();
          }
        }
        // the outer strands are lit, which shows the shape
        if (isEdge) ctx.strokeStyle = (r === 0 ? inner : outer)(0.2 + 0.2 * r);
        ctx.lineWidth = lineWidth;
        ctx.globalAlpha = alpha * faintness * ribbon.alpha * (isEdge ? 1 : 0.55);
        ctx.stroke();
      }
    });
  }

  // the ends fade out
  if (!all[0]?.closed) {
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "destination-out";
    const room = scene.width * 0.12;
    for (const [end, inside] of [[0, room], [scene.width, scene.width - room]]) {
      const paint = ctx.createLinearGradient(end, 0, inside, 0);
      paint.addColorStop(0, "rgb(0 0 0 / 1)");
      paint.addColorStop(1, "rgb(0 0 0 / 0)");
      ctx.fillStyle = paint;
      ctx.fillRect(Math.min(end, inside), 0, room, scene.height);
    }
  }
  ctx.restore();
}

// heights: 0-1, or -1 to 1 for a wave. colors: at the bottom of a bar, and at its end.
// highlight: for what should stand out from those. time: seconds, for what moves by itself
export function draw(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  settings: VisualizerSettings,
  heights: Float32Array,
  colors: [string, string],
  highlight: string,
  time: number,
) {
  const { style } = settings;
  if (style === "ribbon") {
    drawRibbons(ctx, scene, settings, heights, colors, highlight, time);
    return;
  }
  if (style === "bars" || style === "blocks") {
    drawBars(ctx, scene, settings, heights, colors);
    return;
  }
  const count = heights.length;
  const thickness = settings.thickness / 100;
  // a line would only be faint where it's low
  const isSolid = style === "line" || style === "wave";

  for (const track of tracks(scene, settings)) {
    const paint = track.gradient(ctx);
    paint.addColorStop(0, faded(ctx, colors[0], isSolid ? 1 : BASE));
    paint.addColorStop(FULL, faded(ctx, colors[1], 1));
    ctx.strokeStyle = ctx.fillStyle = paint;
    ctx.beginPath();

    ctx.setLineDash([]);
    ctx.lineJoin = "round";
    ctx.lineWidth = 1 + thickness * 5;
    const points = Array.from(heights, (height, i) => {
      const along = track.closed ? (i + 0.5) / count : i / (count - 1);
      const part = style === "wave" ? swing(track, height) : height;
      return track.at(along, part * track.reach(along));
    });
    curve(ctx, points, track.closed);
    if (style !== "hills") {
      ctx.stroke();
    } else if (track.closed) {
      // without the circle inside, or it would shine through a cover with see-through parts
      const base = points.map((_, i) => track.at((i + 0.5) / count, 0));
      curve(ctx, base, true);
      ctx.fill("evenodd");
    } else {
      ctx.lineTo(...track.at(1, 0));
      ctx.lineTo(...track.at(0, 0));
      ctx.fill();
    }
  }
}

// how much of the visualizer goes away behind text. Text is easier to read on thin lines
const DIM = 0.68;
const DIM_LINES = 0.45;
const SOFT = 40; // px, how far that fades out around it
const BLUR = 8; // the mask is blurred this much smaller

let mask: { key: string; canvas: HTMLCanvasElement } | null = null;

// a black box with soft edges. In its final size, as making it larger is slow
function softBox(width: number, height: number) {
  const canvas = (w: number, h: number) =>
    Object.assign(document.createElement("canvas"), { width: Math.ceil(w), height: Math.ceil(h) });
  const small = canvas(width / BLUR, height / BLUR);
  const ctx = small.getContext("2d")!;
  // only the blurred shadow of a box that's outside of the picture itself
  ctx.shadowColor = "#000";
  ctx.shadowBlur = (SOFT * 1.5) / BLUR;
  ctx.shadowOffsetX = small.width * 2;
  const edge = SOFT / BLUR;
  ctx.fillRect(edge - small.width * 2, edge, small.width - edge * 2, small.height - edge * 2);
  const large = canvas(width, height);
  large.getContext("2d")!.drawImage(small, 0, 0, large.width, large.height);
  return large;
}

// Makes what was drawn faint in this area, with soft edges, so text on it stays readable
export function dim(
  ctx: CanvasRenderingContext2D,
  area: Area,
  { ratio }: Scene,
  style: VisualizerSettings["style"],
) {
  // in steps, or it would be made again in every frame while the page grows for focus mode
  const [width, height] = [area.width, area.height].map(
    (size) => Math.ceil(((size + SOFT * 4) * ratio) / 32) * 32,
  );
  const key = `${width} ${height}`;
  if (mask?.key !== key) mask = { key, canvas: softBox(width, height) };

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const isThin = style === "line" || style === "wave" || style === "ribbon";
  ctx.globalAlpha = isThin ? DIM_LINES : DIM;
  ctx.globalCompositeOperation = "destination-out";
  const x = Math.round((area.x + area.width / 2) * ratio - width / 2);
  const y = Math.round((area.y + area.height / 2) * ratio - height / 2);
  ctx.drawImage(mask.canvas, x, y);
  ctx.restore();
}
