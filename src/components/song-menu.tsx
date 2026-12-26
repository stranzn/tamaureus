import { createSignal } from "solid-js";
import ContextMenu from "./context-menu";
import { ListPlus, PencilSimple, Queue } from "./icons";
import { queueStore } from "../store/queueStore";
import { editSong } from "../store/songEditStore";

interface Song {
  id: number;
  title: string;
}

// The right-click menu for the songs of an album or playlist. Deleting isn't in it: next to
// a playlist it wouldn't be clear whether the song leaves the playlist or the library
export function createSongMenu(onEdited: Parameters<typeof editSong>[1]) {
  const [at, setAt] = createSignal<{ x: number; y: number; song: Song } | null>(null);

  const openMenu = (e: MouseEvent, song: Song) => {
    e.preventDefault();
    setAt({ x: e.clientX, y: e.clientY, song });
  };

  const SongMenu = () => (
    <ContextMenu
      show={!!at()}
      x={at()?.x ?? 0}
      y={at()?.y ?? 0}
      title={at()?.song.title}
      actions={[
        { label: "Play next", icon: Queue, onClick: () => queueStore.playNext([at()!.song.id]) },
        { label: "Add to queue", icon: ListPlus, onClick: () => queueStore.addToQueue([at()!.song.id]) },
        { label: "Edit metadata", icon: PencilSimple, onClick: () => editSong(at()!.song.id, onEdited) },
      ]}
      onClose={() => setAt(null)}
    />
  );

  return { openMenu, SongMenu };
}
