import type { Component } from "solid-js";

// Phosphor icons (phosphoricons.com), each named as it is there. To add one: import its file
// from assets/bold (or assets/fill for a solid one) and pass it to icon()
import arrowCounterClockwise from "@phosphor-icons/core/assets/bold/arrow-counter-clockwise-bold.svg?raw";
import arrowLeft from "@phosphor-icons/core/assets/bold/arrow-left-bold.svg?raw";
import arrowSquareOut from "@phosphor-icons/core/assets/bold/arrow-square-out-bold.svg?raw";
import books from "@phosphor-icons/core/assets/bold/books-bold.svg?raw";
import broom from "@phosphor-icons/core/assets/bold/broom-bold.svg?raw";
import camera from "@phosphor-icons/core/assets/bold/camera-bold.svg?raw";
import caretDown from "@phosphor-icons/core/assets/bold/caret-down-bold.svg?raw";
import caretRight from "@phosphor-icons/core/assets/bold/caret-right-bold.svg?raw";
import check from "@phosphor-icons/core/assets/bold/check-bold.svg?raw";
import checkCircle from "@phosphor-icons/core/assets/bold/check-circle-bold.svg?raw";
import circleNotch from "@phosphor-icons/core/assets/bold/circle-notch-bold.svg?raw";
import cornersIn from "@phosphor-icons/core/assets/bold/corners-in-bold.svg?raw";
import cornersOut from "@phosphor-icons/core/assets/bold/corners-out-bold.svg?raw";
import dotsSixVertical from "@phosphor-icons/core/assets/bold/dots-six-vertical-bold.svg?raw";
import dotsThree from "@phosphor-icons/core/assets/bold/dots-three-bold.svg?raw";
import downloadSimple from "@phosphor-icons/core/assets/bold/download-simple-bold.svg?raw";
import gearSix from "@phosphor-icons/core/assets/bold/gear-six-bold.svg?raw";
import headphones from "@phosphor-icons/core/assets/bold/headphones-bold.svg?raw";
import listBullets from "@phosphor-icons/core/assets/bold/list-bullets-bold.svg?raw";
import listPlus from "@phosphor-icons/core/assets/bold/list-plus-bold.svg?raw";
import magnifyingGlass from "@phosphor-icons/core/assets/bold/magnifying-glass-bold.svg?raw";
import musicNote from "@phosphor-icons/core/assets/bold/music-note-bold.svg?raw";
import pencilSimple from "@phosphor-icons/core/assets/bold/pencil-simple-bold.svg?raw";
import playlist from "@phosphor-icons/core/assets/bold/playlist-bold.svg?raw";
import plus from "@phosphor-icons/core/assets/bold/plus-bold.svg?raw";
import pushPin from "@phosphor-icons/core/assets/bold/push-pin-bold.svg?raw";
import pushPinSlash from "@phosphor-icons/core/assets/bold/push-pin-slash-bold.svg?raw";
import queue from "@phosphor-icons/core/assets/bold/queue-bold.svg?raw";
import repeat from "@phosphor-icons/core/assets/bold/repeat-bold.svg?raw";
import repeatOnce from "@phosphor-icons/core/assets/bold/repeat-once-bold.svg?raw";
import shuffle from "@phosphor-icons/core/assets/bold/shuffle-bold.svg?raw";
import speakerHigh from "@phosphor-icons/core/assets/bold/speaker-high-bold.svg?raw";
import speakerX from "@phosphor-icons/core/assets/bold/speaker-x-bold.svg?raw";
import squaresFour from "@phosphor-icons/core/assets/bold/squares-four-bold.svg?raw";
import timer from "@phosphor-icons/core/assets/bold/timer-bold.svg?raw";
import trash from "@phosphor-icons/core/assets/bold/trash-bold.svg?raw";
import vinylRecord from "@phosphor-icons/core/assets/bold/vinyl-record-bold.svg?raw";
import warningCircle from "@phosphor-icons/core/assets/bold/warning-circle-bold.svg?raw";
import waveform from "@phosphor-icons/core/assets/bold/waveform-bold.svg?raw";
import x from "@phosphor-icons/core/assets/bold/x-bold.svg?raw";
import pauseFill from "@phosphor-icons/core/assets/fill/pause-fill.svg?raw";
import playFill from "@phosphor-icons/core/assets/fill/play-fill.svg?raw";
import skipBackFill from "@phosphor-icons/core/assets/fill/skip-back-fill.svg?raw";
import skipForwardFill from "@phosphor-icons/core/assets/fill/skip-forward-fill.svg?raw";

interface IconProps {
  size?: number;
  class?: string;
}

// takes the shapes out of the file's <svg>, to put them in one with our size and class.
// The colour is the text colour around it
const icon = (file: string): Component<IconProps> => {
  const shapes = file.slice(file.indexOf(">") + 1, file.lastIndexOf("</svg>"));
  return (props) => (
    <svg
      width={props.size ?? 24}
      height={props.size ?? 24}
      viewBox="0 0 256 256"
      fill="currentColor"
      class={props.class}
      aria-hidden="true"
      innerHTML={shapes}
    />
  );
};

export const ArrowCounterClockwise = icon(arrowCounterClockwise);
export const ArrowLeft = icon(arrowLeft);
export const ArrowSquareOut = icon(arrowSquareOut);
export const Books = icon(books);
export const Broom = icon(broom);
export const Camera = icon(camera);
export const CaretDown = icon(caretDown);
export const CaretRight = icon(caretRight);
export const Check = icon(check);
export const CheckCircle = icon(checkCircle);
export const CircleNotch = icon(circleNotch);
export const CornersIn = icon(cornersIn);
export const CornersOut = icon(cornersOut);
export const DotsSixVertical = icon(dotsSixVertical);
export const DotsThree = icon(dotsThree);
export const DownloadSimple = icon(downloadSimple);
export const GearSix = icon(gearSix);
export const Headphones = icon(headphones);
export const ListBullets = icon(listBullets);
export const ListPlus = icon(listPlus);
export const MagnifyingGlass = icon(magnifyingGlass);
export const MusicNote = icon(musicNote);
export const PencilSimple = icon(pencilSimple);
export const Playlist = icon(playlist);
export const Plus = icon(plus);
export const PushPin = icon(pushPin);
export const PushPinSlash = icon(pushPinSlash);
export const Queue = icon(queue);
export const Repeat = icon(repeat);
export const RepeatOnce = icon(repeatOnce);
export const Shuffle = icon(shuffle);
export const SpeakerHigh = icon(speakerHigh);
export const SpeakerX = icon(speakerX);
export const SquaresFour = icon(squaresFour);
export const Timer = icon(timer);
export const Trash = icon(trash);
export const VinylRecord = icon(vinylRecord);
export const WarningCircle = icon(warningCircle);
export const Waveform = icon(waveform);
export const X = icon(x);

// solid
export const PauseFill = icon(pauseFill);
export const PlayFill = icon(playFill);
export const SkipBackFill = icon(skipBackFill);
export const SkipForwardFill = icon(skipForwardFill);
