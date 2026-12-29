import { Component } from 'solid-js';
import { SpeakerHigh, SpeakerX } from "../icons";
import { Slider } from '@kobalte/core';

interface VolumeProps {
  volume: number[];
  isMuted: boolean;
  onVolumeChange: (value: number[]) => void;
  onToggleMute: () => void;
  sliderClass?: string; // its width
}

const Volume: Component<VolumeProps> = (props) => {
  return (
    <div class="flex items-center gap-2">
      <button
        onClick={props.onToggleMute}
        class="p-2 rounded-md text-ink-muted hover:text-ink hover:bg-raised transition-colors"
        aria-label={props.isMuted || props.volume[0] === 0 ? 'Unmute' : 'Mute'}
      >
        {props.isMuted || props.volume[0] === 0 ? <SpeakerX size={16} /> : <SpeakerHigh size={16} />}
      </button>
      
      <Slider.Root
        value={props.isMuted ? [0] : props.volume}
        onChange={props.onVolumeChange}
        maxValue={100}
        step={1}
        class={`group relative flex items-center select-none touch-none h-6 cursor-pointer ${props.sliderClass ?? 'w-24'}`}
      >
        {/* The track is what reacts to clicks, so it's much taller than the line in it */}
        <Slider.Track class="flex items-center w-full h-full">
          <div class="relative w-full h-1 rounded-sm overflow-hidden bg-line pointer-events-none">
            <Slider.Fill class="absolute h-full bg-ink-muted group-hover:bg-ink transition-colors" />
          </div>
        </Slider.Track>
        <Slider.Thumb
          aria-label="Volume"
          class="block w-3 h-3 rounded-md bg-ink shadow-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity focus:outline-none"
        />
      </Slider.Root>
    </div>
  );
};

export default Volume;