import { For, Show } from "solid-js";
import { Slider } from "@kobalte/core/slider";
import ColorWheel from "./ColorWheel";
import {
  COLORS,
  ORDERS,
  POSITIONS,
  RANGES,
  resetVisualizer,
  setVisualizer,
  STYLES,
  visualizer,
} from "../../store/visualizerStore";

// Everything that can be changed about the visualizer. The page behind it shows it right away
export default function VisualizerOptions() {
  const isWave = () => visualizer.style === "wave";

  return (
    // as high as fits below the title bar and the row it belongs to
    <div class="flex max-h-[calc(100vh-var(--title-bar)-6rem)] w-72 flex-col gap-3 overflow-y-auto p-4">
      <Choice
        label="Position"
        columns="grid-cols-3"
        options={POSITIONS}
        value={visualizer.position}
        onChoose={(position) => setVisualizer({ position })}
      />
      <Show when={visualizer.position !== "none"}>
        <Choice
          label="Style"
          columns="grid-cols-3"
          options={STYLES}
          value={visualizer.style}
          onChoose={(style) => setVisualizer({ style })}
        />
        <Choice
          label="Colour"
          columns="grid-cols-[repeat(5,auto)]"
          options={COLORS}
          value={visualizer.color}
          onChoose={(color) => setVisualizer({ color })}
        />
        <Show when={visualizer.color === "custom"}>
          <div class="flex flex-col gap-2">
            <ColorWheel
              hue={visualizer.hue}
              saturation={visualizer.saturation}
              shade={visualizer.shade}
              onChange={setVisualizer}
            />
            <Amount label="Shade" value={visualizer.shade} onChange={(shade) => setVisualizer({ shade })} />
          </div>
        </Show>
        {/* a wave is the sound itself, without frequencies */}
        <Show when={!isWave()}>
          <Choice
            label="Frequencies"
            columns="grid-cols-4"
            options={RANGES}
            value={visualizer.range}
            onChoose={(range) => setVisualizer({ range })}
          />
          {/* a circle always has the low ones on top */}
          <Show when={visualizer.position !== "circle"}>
            <Choice
              label="Order"
              columns="grid-cols-2"
              options={ORDERS}
              value={visualizer.order}
              onChoose={(order) => setVisualizer({ order })}
            />
          </Show>
        </Show>

        <div class="flex flex-col">
          <Amount label="Height" value={visualizer.height} onChange={(height) => setVisualizer({ height })} />
          <Amount label="Detail" value={visualizer.detail} onChange={(detail) => setVisualizer({ detail })} />
          <Show when={visualizer.style !== "hills"}>
            <Amount
              label="Thickness"
              value={visualizer.thickness}
              onChange={(thickness) => setVisualizer({ thickness })}
            />
          </Show>
          <Amount
            label="Smoothness"
            value={visualizer.smoothness}
            onChange={(smoothness) => setVisualizer({ smoothness })}
          />
          <Amount
            label="Brightness"
            value={visualizer.strength}
            onChange={(strength) => setVisualizer({ strength })}
          />
        </div>

        <button
          onClick={resetVisualizer}
          class="-mx-2 -my-1 h-7 shrink-0 self-start rounded-md px-2 text-xs font-medium text-ink-muted
            transition-colors hover:bg-raised hover:text-ink"
        >
          Reset
        </button>
      </Show>
    </div>
  );
}

function Choice<T extends string>(props: {
  label: string;
  columns: string; // so that the last row is full too
  options: readonly { value: T; label: string }[];
  value: T;
  onChoose: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={props.label}>
      <p class="mb-1 text-xs font-semibold text-ink-muted">{props.label}</p>
      <div class={`grid gap-1 rounded-lg border border-line bg-field p-1 ${props.columns}`}>
        <For each={props.options}>
          {(option) => (
            <button
              role="radio"
              aria-checked={props.value === option.value}
              onClick={() => props.onChoose(option.value)}
              class="h-7 rounded-md text-xs font-medium transition-colors"
              classList={{
                "bg-raised text-ink": props.value === option.value,
                "text-ink-muted hover:text-ink":
                  props.value !== option.value,
              }}
            >
              {option.label}
            </button>
          )}
        </For>
      </div>
    </div>
  );
}

export function Amount(props: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <Slider
      value={[props.value]}
      onChange={([value]) => props.onChange(value)}
      maxValue={100}
      step={1}
      class="group flex h-7 cursor-pointer touch-none items-center gap-3 select-none"
    >
      <Slider.Label class="w-20 shrink-0 text-xs text-ink">{props.label}</Slider.Label>
      {/* the track is what reacts to clicks, so it's much taller than the line in it */}
      <Slider.Track class="relative flex h-full flex-1 items-center">
        <div class="pointer-events-none relative h-1 w-full overflow-hidden rounded-sm bg-line">
          <Slider.Fill class="absolute h-full bg-ink-muted transition-colors group-hover:bg-ink" />
        </div>
        <Slider.Thumb
          aria-label={props.label}
          class="block size-3 rounded-md bg-ink shadow-md focus:outline-none focus-visible:outline-2"
        />
      </Slider.Track>
    </Slider>
  );
}
