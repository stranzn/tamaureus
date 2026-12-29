import { Component, onCleanup, onMount, Show } from 'solid-js';
import {
  PlayFill,
  PauseFill,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  RepeatOnce,
} from "../icons";
import { Slider } from '@kobalte/core';
import { seekKeyTarget } from '../../utils/keyboard';

interface ButtonsProps {
  isPlaying: boolean;
  onPlayPause: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  shuffle?: boolean;
  repeat?: 'none' | 'one' | 'all';
  onToggleShuffle?: () => void;
  onCycleRepeat?: () => void;
  basic?: boolean; // without shuffle and repeat, for where there's little room
}

// Around the play button. The padding is what can be clicked and lights up on hover, the negative
// margin keeps it from making the row taller
const sideButton = 'p-2 -my-2 rounded-md hover:bg-raised transition-colors';

export const PlayButtons: Component<ButtonsProps> = (props) => (
  <div class="flex items-center justify-center" classList={{ 'gap-3': !props.basic, 'gap-0.5 -mx-2': props.basic }}>
    <Show when={!props.basic}>
      <button
        onClick={props.onToggleShuffle}
        class={sideButton}
        classList={{
          'text-playing': !!props.shuffle,
          'text-ink-muted hover:text-ink': !props.shuffle,
        }}
        aria-label={props.shuffle ? 'Turn shuffle off' : 'Turn shuffle on'}
        aria-pressed={!!props.shuffle}
        title={props.shuffle ? 'Shuffle: on' : 'Shuffle: off'}
      >
        <Shuffle size={16} />
      </button>
    </Show>

    <button 
      onClick={props.onPrev} 
      class={`${sideButton} text-ink-muted hover:text-ink`}
      aria-label="Previous"
    >
      <SkipBack size={20} />
    </button>

    <button
      onClick={props.onPlayPause}
      class="flex items-center justify-center w-11.5 h-7 rounded-lg bg-playing text-on-playing hover:brightness-110 transition-[filter]"
      aria-label={props.isPlaying ? 'Pause' : 'Play'}
    >
      {/* the triangle is drawn off-centre to look right in a circle, which is too far for here */}
      {props.isPlaying ? <PauseFill size={18} /> : <PlayFill size={18} class="-translate-x-px" />}
    </button>

    <button 
      onClick={props.onNext} 
      class={`${sideButton} text-ink-muted hover:text-ink`}
      aria-label="Next"
    >
      <SkipForward size={20} />
    </button>

    <Show when={!props.basic}>
      <button
        onClick={props.onCycleRepeat}
        class={sideButton}
        classList={{
          'text-playing': !!props.repeat && props.repeat !== 'none',
          'text-ink-muted hover:text-ink': !props.repeat || props.repeat === 'none',
        }}
        aria-label="Change repeat mode"
        title={`Repeat: ${props.repeat === 'one' ? 'this song' : props.repeat === 'all' ? 'queue' : 'off'}`}
      >
        <Show when={props.repeat === 'one'} fallback={<Repeat size={16} />}>
          <RepeatOnce size={16} />
        </Show>
      </button>
    </Show>
  </div>
);

interface ScrubberProps {
  currentTime: number;
  duration: number;
  onPreviewSeek: (value: number) => void;
  onSeek: (value: number) => void;
  isDragging: boolean;
  onStartDrag: () => void;
  onCancelDrag: () => void;
}

const Scrubber: Component<ScrubberProps> = (props) => {
  let scrubber!: HTMLDivElement;

  const startDrag = (e: PointerEvent) => {
    if (e.button === 0 && props.duration > 0) props.onStartDrag();
  };

  // The slider would tell a key press only when it loses the focus: until then it stood still,
  // and then the song jumped back to there
  const onKeyDown = (e: KeyboardEvent) => {
    const to = props.duration > 0 ? seekKeyTarget(e, props.currentTime, props.duration) : null;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    props.onSeek(to);
  };

  // capture: before the slider's own handlers
  onMount(() => {
    scrubber.addEventListener('pointerdown', startDrag, true);
    scrubber.addEventListener('pointercancel', props.onCancelDrag, true);
    scrubber.addEventListener('keydown', onKeyDown, true);
    onCleanup(() => {
      scrubber.removeEventListener('pointerdown', startDrag, true);
      scrubber.removeEventListener('pointercancel', props.onCancelDrag, true);
      scrubber.removeEventListener('keydown', onKeyDown, true);
    });
  });

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div class="flex items-center w-full gap-2 text-xs font-medium text-ink-muted">
      <span class="w-10 text-right tabular-nums">
        {formatTime(props.currentTime)}
      </span>

      <Slider.Root
        ref={scrubber}
        value={[props.currentTime]}
        minValue={0}
        maxValue={props.duration || 1} // Prevent divide by zero issues
        step={0.1}
        disabled={props.duration <= 0}
        // not dragging: the drag was cancelled, but the mouse is still down
        onChange={(val: number[]) => props.isDragging && props.onPreviewSeek(val[0])}
        onChangeEnd={(val: number[]) => props.isDragging && props.onSeek(val[0])}
        class="group relative flex items-center select-none touch-none w-full h-6 -my-1 cursor-pointer"
      >
        {/* The track is what reacts to clicks, so it's much taller than the line in it */}
        <Slider.Track class="flex items-center w-full h-full">
          <div class="relative w-full h-1 rounded-sm overflow-hidden bg-line pointer-events-none">
            <Slider.Fill class="absolute h-full bg-playing" />
          </div>
        </Slider.Track>
        {/* Thumb only visible on hover for that 'clean' look */}
        <Slider.Thumb 
          aria-label="Position in the song"
          class="block w-3 h-3 rounded-md shadow-md bg-playing opacity-0 group-hover:opacity-100 transition-opacity focus:outline-none focus-visible:opacity-100"
        />
      </Slider.Root>

      <span class="w-10 tabular-nums">
        {formatTime(props.duration)}
      </span>
    </div>
  );
};

const Controls: Component<ButtonsProps & ScrubberProps> = (props) => (
  <div class="flex flex-col items-center justify-center w-full gap-2">
    <PlayButtons {...props} />
    <Scrubber {...props} />
  </div>
);

export default Controls;
