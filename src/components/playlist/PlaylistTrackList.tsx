import { For, Show } from "solid-js";
import { DotsSixVertical, X, MusicNote, PlayFill, PauseFill } from "../icons";
import ThumbCell from "./ThumbCell";
import { formatDuration } from "../../utils/format";
import { onActivate } from "../../utils/keyboard";

interface Props {
  tracks: any[];
  isEditing: boolean;
  currentPath?: string | null;
  isPlaying?: boolean;
  dragIndex?: number | null;
  dragOverIndex?: number | null;
  onPlay?: (track: any) => void;
  onContextMenu?: (e: MouseEvent, track: any) => void;
  onRemove?: (filePath: string) => void;
  onDragStart?: (index: number) => void;
  onDragOver?: (e: DragEvent, index: number) => void;
  onDragLeave?: () => void;
  onDrop?: () => void;
  onDragEnd?: () => void;
}

export default function PlaylistTrackList(props: Props) {
  return (
    <div class="relative flex-1 flex flex-col min-h-0 px-5 py-4 overflow-hidden">
      <Show when={props.isEditing}>
        <p class="text-sm font-semibold text-ink mb-3 shrink-0">
          In this playlist
        </p>
      </Show>

      <Show
        when={props.tracks.length > 0}
        fallback={
          <div class="flex-1 flex flex-col items-center justify-center text-center">
            <MusicNote size={32} class="text-line-strong mb-3" />
            <p class="text-sm text-ink-muted">No songs yet</p>
            <Show when={props.isEditing}>
              <p class="text-xs text-ink-muted mt-1">Add from your library →</p>
            </Show>
          </div>
        }
      >
        <div class="flex-1 overflow-y-auto space-y-px pr-1">
          <For each={props.tracks}>
            {(track, index) => {
              const isActive = () => props.currentPath === track.file_path;
              const isThisPlaying = () => isActive() && props.isPlaying;

              return (
                <div
                  draggable={props.isEditing}
                  onDragStart={(e) => {
                    e.dataTransfer?.setData("text/plain", track.title ?? "");
                    props.onDragStart?.(index());
                  }}
                  onDragOver={(e) => props.onDragOver?.(e as DragEvent, index())}
                  onDragLeave={() => props.onDragLeave?.()}
                  onDrop={(e) => {
                    e.preventDefault();
                    props.onDrop?.();
                  }}
                  onDragEnd={() => props.onDragEnd?.()}
                  onclick={() => !props.isEditing && props.onPlay?.(track)}
                  onContextMenu={(e) => props.onContextMenu?.(e, track)}
                  role={props.isEditing ? undefined : "button"}
                  tabIndex={props.isEditing ? undefined : 0}
                  onKeyDown={(e) => !props.isEditing && onActivate(e, () => props.onPlay?.(track))}
                  class={`group flex items-center gap-3 px-2 py-2 rounded-lg -outline-offset-2 transition-colors ${
                    props.isEditing
                      ? "cursor-grab active:cursor-grabbing"
                      : "cursor-pointer"
                  } ${
                    props.isEditing && props.dragIndex === index()
                      ? "opacity-40"
                      : props.dragOverIndex === index()
                      ? "bg-accent-soft ring-1 ring-accent"
                      : isActive()
                      ? "bg-playing-soft"
                      : "hover:bg-raised"
                  }`}
                >
                  {/* Drag handle — edit mode only */}
                  <Show when={props.isEditing}>
                    <DotsSixVertical
                      size={16}
                      class="text-line-strong group-hover:text-ink-muted transition-colors shrink-0"
                    />
                  </Show>

                  <div class="relative w-5 h-4 shrink-0 flex items-center justify-end">
                    {/* Track number: fades out on hover (view mode) or when this track is active */}
                    <span class={`text-xs tabular-nums leading-none transition-opacity text-ink-muted ${
                      isActive()
                        ? "opacity-0"
                        : !props.isEditing ? "group-hover:opacity-0 group-focus-visible:opacity-0" : ""
                    }`}>
                      {index() + 1}
                    </span>

                    {/* Play/pause: fades in on hover or permanently when this track is active */}
                    <Show when={!props.isEditing}>
                      <span class={`absolute inset-0 flex items-center justify-end transition-opacity ${
                        isActive() ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
                      }`}>
                        <Show
                          when={isThisPlaying()}
                          fallback={<PlayFill size={12} class="text-playing" />}
                        >
                          <PauseFill size={12} class="text-playing" />
                        </Show>
                      </span>
                    </Show>
                  </div>

                  <ThumbCell
                    thumbnail_base64={track.thumbnail_base64}
                    thumbnail_mime={track.thumbnail_mime}
                    title={track.title}
                  />

                  <div class="flex-1 min-w-0">
                    <p class={`text-sm font-medium truncate ${
                      isActive() ? "text-playing" : "text-ink"
                    }`}>
                      {track.title || "Unknown Title"}
                    </p>
                    <p class="text-xs text-ink-muted truncate">
                      {track.artist_name || "Unknown Artist"}
                    </p>
                  </div>

                  <Show when={!props.isEditing && track.duration_ms > 0}>
                    <span class="shrink-0 text-xs text-ink-muted tabular-nums">
                      {formatDuration(track.duration_ms)}
                    </span>
                  </Show>

                  {/* Edit mode: remove button */}
                  <Show when={props.isEditing}>
                    <button
                      onclick={(e) => {
                        e.stopPropagation();
                        props.onRemove?.(track.file_path);
                      }}
                      aria-label={`Remove ${track.title}`}
                      title="Remove from playlist"
                      class="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1.5 rounded-md hover:bg-danger-soft text-ink-muted hover:text-danger transition shrink-0"
                    >
                      <X size={16} />
                    </button>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
    </div>
  );
}