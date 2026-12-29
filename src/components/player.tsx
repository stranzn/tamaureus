import { playerStore } from '../store/playerStore';
import SongInfo from './player_components/song-info';
import Controls from './player_components/controls';
import Volume from './player_components/volume';
import { ArrowSquareOut, Playlist } from "./icons";

import { queueStore } from '../store/queueStore';
import { popoutStore } from '../store/popoutStore';

export default function Player() {
  const { 
    isPlaying, volume, isMuted, 
    songTitle, artistName, albumCover, 
    duration, displayTime,
    togglePlay, setVolumeLevel, toggleMute, 
    previewSeek, seek, cancelDrag,
    isDragging, setIsDragging,
  } = playerStore;

  return (
    <div 
      class="w-full px-4 py-3 border-t border-line bg-canvas"
    >
      {/* The sides are equally wide, so the controls stay in the middle of the window. They keep
          room for the volume in a small one, where the controls get narrower instead. The gap keeps
          a long title away from the time */}
      <div
        class="grid items-center gap-5
          grid-cols-[minmax(12.5rem,1fr)_minmax(0,min(42%,45rem))_minmax(12.5rem,1fr)]"
      >
        {/* Left */}
        <div class="flex justify-start min-w-0 overflow-hidden">
          <SongInfo 
            cover={albumCover()} 
            title={songTitle()} 
            artist={artistName()} 
          />
        </div>

        {/* Middle */}
        <div class="flex justify-center min-w-0">
          <Controls 
            isPlaying={isPlaying()}
            currentTime={displayTime()}
            duration={duration()}
            onPlayPause={togglePlay}
            onPreviewSeek={previewSeek}
            onSeek={seek}
            isDragging={isDragging()}
            onStartDrag={() => setIsDragging(true)}
            onCancelDrag={cancelDrag}
            onPrev={() => queueStore.skipPrev()}
            onNext={() => queueStore.skipNext()}
            shuffle={queueStore.shuffleEnabled()}
            repeat={queueStore.repeatMode()}
            onToggleShuffle={() => queueStore.toggleShuffle()}
            onCycleRepeat={() => queueStore.cycleRepeat()}
          />
        </div>

        {/* Right */}
        <div class="flex justify-end items-center min-w-0">
          <button
            class="p-2 rounded-md hover:bg-raised transition-colors"
            classList={{
              "text-accent": popoutStore.isOpen(),
              "text-ink-muted hover:text-ink": !popoutStore.isOpen(),
            }}
            onClick={popoutStore.toggle}
            aria-label={popoutStore.isOpen() ? "Close popout player" : "Open popout player"}
            title={popoutStore.isOpen() ? "Close popout player" : "Open popout player"}
          >
            <ArrowSquareOut size={16} />
          </button>
          <button
            class="p-2 rounded-md hover:bg-raised transition-colors"
            classList={{
              "text-accent": queueStore.isOpen(),
              "text-ink-muted hover:text-ink": !queueStore.isOpen(),
            }}
            onClick={() => queueStore.setIsOpen(!queueStore.isOpen())}
            aria-label="Toggle queue"
          >
            <Playlist size={16} />
          </button>
          <Volume 
            volume={volume()}
            isMuted={isMuted()}
            onVolumeChange={setVolumeLevel}
            onToggleMute={toggleMute}
          />
        </div>

      </div>
    </div>
  );
}