import { Component } from 'solid-js';
import { SpeakerHigh, SpeakerX } from "../icons";
import { Slider } from '@kobalte/core';

interface VolumeProps {
  volume: number[];
  isMuted: boolean;
  onVolumeChange: (value: number[]) => void;
  onToggleMute: () => void;
}

const Volume: Component<VolumeProps> = (props) => {
  return (
    <div class="flex items-center gap-2">
      <button
        onClick={props.onToggleMute}
        class="p-2 rounded-full text-ink-muted hover:text-ink hover:bg-raised transition-colors"
        aria-label={props.isMuted ? 'Unmute' : 'Mute'}
      >
        {props.isMuted || props.volume[0] === 0 ? <SpeakerX size={18} /> : <SpeakerHigh size={18} />}
      </button>
      
      <Slider.Root
        value={props.isMuted ? [0] : props.volume}
        onChange={props.onVolumeChange}
        maxValue={100}
        step={1}
        class="group relative flex items-center select-none touch-none w-24 h-5 cursor-pointer"
      >
        <Slider.Track class="relative grow rounded-full h-1 overflow-hidden bg-line">
          <Slider.Fill class="absolute rounded-full h-full bg-ink-muted group-hover:bg-ink transition-colors" />
        </Slider.Track>
        <Slider.Thumb
          class="block w-3 h-3 rounded-full bg-ink shadow-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity focus:outline-none"
        />
      </Slider.Root>
    </div>
  );
};

export default Volume;