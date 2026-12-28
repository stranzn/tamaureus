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
      <div class="flex items-center justify-between w-full h-full max-w mx-auto">
        
        {/* Left: Width 30% - Aligned Start */}
        <div class="flex justify-start w-[30%] min-w-[180px] overflow-hidden">
          <SongInfo 
            cover={albumCover()} 
            title={songTitle()} 
            artist={artistName()} 
          />
        </div>

        {/* Middle: Width 40% - Aligned Center */}
        <div class="flex justify-center w-[40%] max-w-[722px]">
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

        {/* Right: Width 30% - Aligned End */}
        <div class="flex justify-end items-center w-[30%] min-w-[180px]">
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