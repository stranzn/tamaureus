import { Component, createSignal, createEffect, Show } from 'solid-js';
import {
  PlayFill,
  PauseFill,
  SkipBackFill,
  SkipForwardFill,
  Shuffle,
  Repeat,
  RepeatOnce,
} from "../icons";
import { Slider } from '@kobalte/core';

interface ControlsProps {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  onPlayPause: () => void;
  onPreviewSeek: (value: number) => void;
  onSeek: (value: number) => void;
  onPrev?: () => void;
  onNext?: () => void;
  shuffle?: boolean;
  repeat?: 'none' | 'one' | 'all';
  onToggleShuffle?: () => void;
  onCycleRepeat?: () => void;
  onStartDrag?: () => void;
  onEndDrag?: () => void;
}

const Controls: Component<ControlsProps> = (props) => {
  const [localValue, setLocalValue] = createSignal(props.currentTime);
  const [isInternalDragging, setIsInternalDragging] = createSignal(false);

  createEffect(() => {
    if (!isInternalDragging()) {
      setLocalValue(props.currentTime);
    }
  });

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div class="flex flex-col items-center justify-center w-full gap-2">
      
      {/* Top Row: Buttons */}
      <div class="flex items-center justify-center gap-6">
        <button
          onClick={props.onToggleShuffle}
          class="transition-colors"
          classList={{
            'text-accent': !!props.shuffle,
            'text-ink-muted hover:text-ink': !props.shuffle,
          }}
          aria-label={props.shuffle ? 'Turn shuffle off' : 'Turn shuffle on'}
          aria-pressed={!!props.shuffle}
          title={props.shuffle ? 'Shuffle: on' : 'Shuffle: off'}
        >
          <Shuffle size={16} />
        </button>

        <button 
          onClick={props.onPrev} 
          class="text-ink-muted hover:text-ink transition-colors"
          aria-label="Previous"
        >
          <SkipBackFill size={20} />
        </button>

        <button
          onClick={props.onPlayPause}
          class="flex items-center justify-center w-8 h-8 rounded-full bg-playing text-on-playing hover:brightness-110 transition-[filter]"
          aria-label={props.isPlaying ? 'Pause' : 'Play'}
        >
          {props.isPlaying ? <PauseFill size={16} /> : <PlayFill size={16} />}
        </button>

        <button 
          onClick={props.onNext} 
          class="text-ink-muted hover:text-ink transition-colors"
          aria-label="Next"
        >
          <SkipForwardFill size={20} />
        </button>

        <button
          onClick={props.onCycleRepeat}
          class="transition-colors"
          classList={{
            'text-accent': !!props.repeat && props.repeat !== 'none',
            'text-ink-muted hover:text-ink': !props.repeat || props.repeat === 'none',
          }}
          aria-label="Change repeat mode"
          title={`Repeat: ${props.repeat === 'one' ? 'this song' : props.repeat === 'all' ? 'queue' : 'off'}`}
        >
          <Show when={props.repeat === 'one'} fallback={<Repeat size={16} />}>
            <RepeatOnce size={16} />
          </Show>
        </button>
      </div>

      {/* Bottom Row: Scrubber */}
      <div class="flex items-center w-full gap-2 text-xs font-medium text-ink-muted">
        <span class="w-10 text-right tabular-nums">
          {formatTime(localValue())}
        </span>

        <Slider.Root
          value={[localValue()]}
          minValue={0}
          maxValue={props.duration || 1} // Prevent divide by zero issues
          step={0.1}
          disabled={props.duration <= 0}
          onPointerDown={() => {
            // disabled, so no onChangeEnd would follow to end the drag
            if (props.duration <= 0) return;
            setIsInternalDragging(true);
            props.onStartDrag?.();
          }}
          onChange={(val: number[]) => {
            setLocalValue(val[0]);
            props.onPreviewSeek(val[0]);
          }}
          onChangeEnd={(val: number[]) => {
            props.onSeek(val[0]);
            setIsInternalDragging(false);
            props.onEndDrag?.();
            setTimeout(() => setLocalValue(props.currentTime), 50);
          }}
          class="group relative flex items-center select-none touch-none w-full h-6 -my-1 cursor-pointer"
        >
          {/* The track is what reacts to clicks, so it's much taller than the line in it */}
          <Slider.Track class="flex items-center w-full h-full">
            <div class="relative w-full h-1 rounded-full overflow-hidden bg-line pointer-events-none">
              <Slider.Fill class="absolute h-full rounded-full bg-playing" />
            </div>
          </Slider.Track>
          {/* Thumb only visible on hover for that 'clean' look */}
          <Slider.Thumb 
            class="block w-3 h-3 rounded-full shadow-md bg-playing opacity-0 group-hover:opacity-100 transition-opacity focus:outline-none focus-visible:opacity-100"
          />
        </Slider.Root>

        <span class="w-10 tabular-nums">
          {formatTime(props.duration)}
        </span>
      </div>

    </div>
  );
};

export default Controls;
