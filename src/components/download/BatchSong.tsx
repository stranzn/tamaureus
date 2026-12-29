import { createEffect, Match, on, Show, Switch } from "solid-js";
import { PencilSimple, X } from "../icons";
import ThumbCell from "../playlist/ThumbCell";
import ProgressBar, { explainError, iconButton, smallButton } from "./shared";
import SongCover from "./SongCover";
import { ytdlpStore, type DownloadJob } from "../../store/ytdlpStore";
import { formatDuration } from "../../utils/format";
import { imageUrl } from "../../utils/image";

// a song of a playlist that's being downloaded
export default function BatchSong(props: { job: DownloadJob }) {
  const job = () => props.job;
  const song = () => ytdlpStore.songOf(job());
  const title = () => song().title.trim() || job().track?.title || job().title || job().url;
  const isOpen = () => ytdlpStore.state.editingId === job().id;
  const canEdit = () => job().status === "ready";
  const isPending = () => job().status === "queued" || job().status === "downloading";
  const issue = () => ytdlpStore.issueToShow(job());
  const failed = () => job().status === "error" || issue() === "failed";

  const problem = () => {
    if (job().status === "error") return explainError(job().error ?? "");
    if (job().status !== "ready") return null;
    switch (issue()) {
      case "album":
        return `Check the album, you already have another ${song().album}`;
      case "same":
        return `You have a song with this name, ${formatDuration(job().sameSong?.duration_ms ?? 0)} long. This one is ${formatDuration(job().track?.duration_ms ?? 0)}`;
      case "title":
        return "This song needs a title";
      case "failed":
        return `Couldn't be added: ${job().error}`;
      default:
        return null;
    }
  };

  // album too, so what's wrong can be seen without opening every song
  const details = () =>
    job().track
      ? [song().artist || "Unknown Artist", song().album].filter(Boolean).join(" · ")
      : song().artist;

  let row!: HTMLLIElement;
  let button!: HTMLButtonElement;
  createEffect(
    on(isOpen, (isOpen, wasOpen) => {
      if (isOpen) row.scrollIntoView({ block: "nearest" }); // came from "Next song"
      // the panel took the focus with it when it closed
      else if (wasOpen) {
        queueMicrotask(() => {
          const isLost = document.activeElement === document.body;
          if (isLost && !ytdlpStore.state.editingId) button.focus({ preventScroll: true });
        });
      }
    }),
  );

  return (
    <li
      ref={row}
      // the margins: not behind the top of the card, which stays in view
      class="group scroll-mt-44 @lg:scroll-mt-30 scroll-mb-4 flex min-h-13 items-center gap-3 rounded-lg px-3 transition-colors"
      classList={{ "bg-raised": isOpen(), "hover:bg-raised": canEdit() && !isOpen() }}
    >
      <button
        ref={button}
        class="flex min-w-0 flex-1 items-center gap-3 self-stretch rounded-md py-1 text-left"
        classList={{ "opacity-60": job().status === "queued" }}
        disabled={!canEdit()}
        aria-pressed={isOpen()}
        title={canEdit() ? "Edit this song" : (job().error ?? undefined)}
        onClick={() => ytdlpStore.setEditing(isOpen() ? null : job().id)}
      >
        <Show
          when={job().track?.thumbnail_base64}
          fallback={<SongCover src={job().thumbnail} class="size-9 rounded-md" />}
        >
          <ThumbCell
            src={imageUrl(job().track!.thumbnail_base64!, job().track!.thumbnail_mime)}
          />
        </Show>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-medium text-ink">{title()}</span>
          <Show
            when={problem()}
            fallback={
              <span class="block truncate text-xs text-ink-muted">{details()}</span>
            }
          >
            <span
              class="line-clamp-2 text-xs"
              classList={{ "text-danger": failed(), "text-warning": !failed() }}
            >
              {problem()}
            </span>
          </Show>
        </span>
        <Show when={canEdit() && !issue()}>
          <span class="flex shrink-0 items-center gap-3 pr-1 text-xs text-ink-muted">
            <Show
              when={job().sameSong && job().onSame === "keep_mine"}
              fallback={<Show when={ytdlpStore.isEdited(job())}>Edited</Show>}
            >
              Keeps yours
            </Show>
            <PencilSimple
              size={16}
              class={`transition-colors ${isOpen() ? "text-accent" : "group-hover:text-ink"}`}
            />
          </span>
        </Show>
      </button>

      <div class="flex shrink-0 items-center gap-2 text-xs text-ink-muted tabular-nums empty:hidden">
        <Switch>
          <Match when={job().status === "queued"}>Waiting</Match>
          <Match when={job().status === "downloading"}>
            <Show
              when={job().stage === "downloading" && job().percent !== null}
              fallback={job().stage === "processing" ? "Converting…" : "Starting…"}
            >
              <span class="w-18">
                <ProgressBar percent={job().percent} />
              </span>
              <span class="w-8 text-right">{Math.floor(job().percent!)}%</span>
            </Show>
          </Match>
          <Match when={job().status === "adding"}>Adding…</Match>
        </Switch>

        <Show when={failed()}>
          <button
            class={smallButton}
            disabled={!ytdlpStore.isReady()}
            onClick={() => ytdlpStore.tryAgain(job().id)}
          >
            Try again
          </button>
        </Show>
        <Show when={canEdit() && issue() === "same"}>
          <button class={smallButton} onClick={() => ytdlpStore.answerSame(job().id, "keep_mine")}>
            Keep mine
          </button>
          <button class={smallButton} onClick={() => ytdlpStore.answerSame(job().id, "add_both")}>
            Add both
          </button>
        </Show>
        <Show when={canEdit() && issue() && issue() !== "same" && !failed()}>
          <button class={smallButton} onClick={() => ytdlpStore.setEditing(job().id)}>
            Edit
          </button>
        </Show>
        {/* only on hover while there's nothing wrong, as it's on every row then */}
        <Show when={failed() || isPending()}>
          <button
            class={iconButton}
            classList={{
              "opacity-0 group-hover:opacity-100 focus-visible:opacity-100": isPending(),
            }}
            title="Discard song"
            aria-label="Discard song"
            onClick={() => ytdlpStore.discardSong(job().id)}
          >
            <X size={16} />
          </button>
        </Show>
      </div>
    </li>
  );
}
