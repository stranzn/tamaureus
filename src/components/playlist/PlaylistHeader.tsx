import { Show } from "solid-js";
import {
  ArrowLeft,
  Camera,
  PencilSimple,
  Check,
  PlayFill,
  Shuffle,
  PushPin,
  PushPinSlash,
} from "../icons";
import PlaylistCover from "./PlaylistCover";
import ArtBackdrop from "../art-backdrop";

interface Props {
  name: string;
  description: string;
  coverAssetUrl: string | null;
  coverTracks: any[];
  trackCount: number;
  totalDuration: string;
  isEditing: boolean;
  isPinned: boolean;
  isSaving: boolean;
  saveSuccess: boolean;
  onBack: () => void;
  onTogglePin: () => void;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  onCoverClick: () => void;
  onNameChange: (v: string) => void;
  onDescriptionChange: (v: string) => void;
  onPlay: () => void;
  onShuffle: () => void;
  onCoverRemove: () => void;
}

export default function PlaylistHeader(props: Props) {
  // without a cover of its own, the first of the four on it
  const backdrop = () => {
    const track = props.coverTracks[0];
    return (
      props.coverAssetUrl ??
      (track ? `data:${track.thumbnail_mime};base64,${track.thumbnail_base64}` : null)
    );
  };

  return (
    <>
    <ArtBackdrop
      src={backdrop()}
      class="inset-x-0 top-0 h-84 mask-[linear-gradient(to_bottom,black_35%,transparent)]"
    />

    <div class="relative px-6 pt-5 pb-6 shrink-0">

      {/* Top bar */}
      <div class="flex items-center justify-between mb-6">
        <button
          onclick={props.onBack}
          class="flex items-center gap-1.5 text-xs text-ink/80
            hover:text-ink transition-colors"
        >
          <ArrowLeft size={14} />
          Back to Library
        </button>

        <div class="flex items-center gap-2">
          <Show when={!props.isEditing}>
            <button
              onclick={props.onTogglePin}
              title={props.isPinned ? "Remove from the sidebar" : "Show in the sidebar"}
              class="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm
                text-ink/80 hover:text-ink
                border border-ink/25 hover:border-ink/50
                transition-all"
            >
              <Show when={props.isPinned} fallback={<PushPin size={13} />}>
                <PushPinSlash size={13} />
              </Show>
              {props.isPinned ? "Unpin" : "Pin"}
            </button>
            <button
              onclick={props.onEdit}
              class="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm
                text-ink/80 hover:text-ink
                border border-ink/25 hover:border-ink/50
                transition-all"
            >
              <PencilSimple size={13} />
              Edit
            </button>
          </Show>

          <Show when={props.isEditing}>
            <button
              onclick={props.onCancel}
              class="px-4 py-1.5 rounded-lg text-sm
                text-ink/80 hover:text-ink
                hover:bg-raised transition-all"
            >
              Cancel
            </button>
            <button
              disabled={props.isSaving}
              onclick={props.onSave}
              class={`flex items-center gap-1.5 px-5 py-1.5 rounded-lg text-sm font-semibold transition-all duration-200 ${
                props.saveSuccess
                  ? "bg-success text-on-status"
                  : "bg-accent text-on-accent hover:bg-accent-hover active:scale-95"
              }`}
            >
              <Show when={props.saveSuccess}><Check size={14} /></Show>
              {props.isSaving ? "Saving…" : props.saveSuccess ? "Saved" : "Save"}
            </button>
          </Show>
        </div>
      </div>

      {/* Hero row */}
      <div class="flex items-end gap-7">

        {/* Cover art */}
        <button
          type="button"
          onclick={props.onCoverClick}
          disabled={!props.isEditing}
          class={`relative w-44 h-44 rounded-lg overflow-hidden shrink-0 group shadow-cover ${
            props.isEditing ? "cursor-pointer" : "cursor-default"
          }`}
          style="padding: 0; border: none; background: none;"
        >
          <PlaylistCover
            coverUrl={props.coverAssetUrl}
            thumbnails={props.coverTracks
              .filter((t) => t.thumbnail_base64)
              .map((t) => ({ base64: t.thumbnail_base64, mime: t.thumbnail_mime }))}
            class="w-full h-full"
          />

          <Show when={props.isEditing}>
            <div class="absolute inset-0 bg-overlay flex flex-col items-center justify-center gap-2
              opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none">
              <Camera size={26} class="text-on-overlay" />
              <span class="text-on-overlay text-xs font-medium">Change cover</span>

              <Show when={props.coverAssetUrl}>
                <button
                  type="button"
                  onclick={(e) => {
                    e.stopPropagation();
                    props.onCoverRemove();
                  }}
                  class="mt-1 text-[11px] text-on-overlay underline underline-offset-2 hover:no-underline pointer-events-auto"
                >
                  Remove cover
                </button>
              </Show>
            </div>
          </Show>
        </button>

        {/* Metadata */}
        <div class="flex-1 min-w-0 pb-1">
          <p class="text-sm font-semibold text-ink/80 mb-3">
            Playlist
          </p>

          {/* Name */}
          <Show
            when={props.isEditing}
            fallback={
              <h1 class="text-[2rem] font-bold leading-tight text-ink mb-2">
                {props.name}
              </h1>
            }
          >
            <div class="flex items-center gap-2 mb-2">
              <input
                class="text-[2rem] font-bold leading-tight bg-transparent
                  border-b-2 border-accent
                  text-ink outline-none flex-1 min-w-0"
                value={props.name}
                onInput={(e) => props.onNameChange(e.currentTarget.value)}
              />
              <PencilSimple size={15} class="text-ink/80 shrink-0" />
            </div>
          </Show>

          {/* Description */}
          <Show
            when={props.isEditing}
            fallback={
              <Show when={props.description}>
                <p class="text-sm text-ink/80 mb-4">{props.description}</p>
              </Show>
            }
          >
            <div class="flex items-start gap-2 mb-5">
              <textarea
                rows={2}
                class="text-sm bg-transparent border-b border-line-strong focus:border-accent
                  text-ink outline-none resize-none flex-1"
                value={props.description}
                onInput={(e) => props.onDescriptionChange(e.currentTarget.value)}
                placeholder="Add a description…"
              />
              <PencilSimple size={13} class="text-ink/80 shrink-0 mt-1" />
            </div>
          </Show>

          {/* Stats + Play + Shuffle */}
          <div class="flex items-center gap-3">
            <Show when={!props.isEditing && props.trackCount > 0}>
              <button
                onclick={props.onPlay}
                class="flex items-center gap-2 px-6 py-2.5 rounded-lg
                  bg-accent text-on-accent font-semibold text-sm
                  hover:bg-accent-hover active:scale-95 transition-all"
              >
                <PlayFill size={16} />
                Play
              </button>

              <button
                onclick={props.onShuffle}
                class="flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold
                  text-ink/80 border border-ink/25
                  hover:border-ink/50 hover:text-ink
                  active:scale-95 transition-all"
              >
                <Shuffle size={16} />
                Shuffle
              </button>
            </Show>

            <p class="text-xs text-ink/80">
              {props.trackCount} {props.trackCount === 1 ? "song" : "songs"}
              <Show when={props.trackCount > 0}> · {props.totalDuration}</Show>
            </p>
          </div>
        </div>
      </div>
    </div>
    </>
  );
}