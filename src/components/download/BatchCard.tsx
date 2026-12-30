import { createMemo, createSignal, For, Show } from "solid-js";
import { useNavigate } from "@solidjs/router";
import { ask } from "../../store/dialogStore";
import { CaretDown, X } from "../icons";
import BatchSong from "./BatchSong";
import ProgressBar, { iconButton, primaryButton, quietButton, smallButton } from "./shared";
import SongCover from "./SongCover";
import { ytdlpStore, type Batch, type DownloadJob } from "../../store/ytdlpStore";

const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;
const isAdded = (job: DownloadJob) => job.status === "done" || job.status === "duplicate";
const isDownloaded = (job: DownloadJob) =>
  isAdded(job) || job.status === "ready" || job.status === "adding";
const needsUser = (job: DownloadJob) =>
  job.status === "error" || !!ytdlpStore.issueToShow(job);

// The downloads of one playlist. Its songs can be edited until they're added, and leave the
// list then, so what's left is what still has to happen. The ones that need the user come first
export default function BatchCard(props: { batch: Batch }) {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = createSignal(true);

  const batch = () => props.batch;
  const jobs = createMemo(() => ytdlpStore.jobsOf(batch().id));
  const added = () => jobs().filter(isAdded).length;
  const downloaded = () => jobs().filter(isDownloaded).length;
  const problemCount = () => jobs().filter(needsUser).length;
  // a song that's being edited stays where it is, also when that solves or causes a problem
  const problems = createMemo<DownloadJob[]>((before) => {
    const isEditing = (j: DownloadJob) => j.id === ytdlpStore.state.editingId;
    return jobs().filter((j) => (isEditing(j) ? before.includes(j) : needsUser(j)));
  }, []);
  const others = createMemo(() => jobs().filter((j) => !isAdded(j) && !problems().includes(j)));
  const isPending = () =>
    jobs().some((j) => j.status === "queued" || j.status === "downloading");
  const isDone = () => added() === jobs().length;

  const progressText = () => {
    const total = jobs().length;
    if (batch().adding) {
      const rest = isPending() ? ", the rest is added when it's downloaded" : "";
      return `${added()} of ${total} added${rest}`;
    }
    return downloaded() === total
      ? `${songs(total)} downloaded`
      : `${downloaded()} of ${total} downloaded`;
  };
  const progress = () => {
    const parts = jobs().map((j) => {
      if (batch().adding ? isAdded(j) : isDownloaded(j)) return 1;
      return !batch().adding && j.status === "downloading" ? (j.percent ?? 0) / 100 : 0;
    });
    return (parts.reduce<number>((sum, part) => sum + part, 0) / parts.length) * 100;
  };

  const doneText = () => {
    if (jobs().length === 0) return "All of its songs were in your library already";
    const duplicates = jobs().filter((j) => j.status === "duplicate").length;
    return duplicates > 0
      ? `${songs(added() - duplicates)} added, ${duplicates} already in your library`
      : `${songs(added())} added`;
  };

  const problemTitle = () => {
    const count = problemCount();
    if (count === 0) return "Solved";
    return `${songs(count)} ${count === 1 ? "needs" : "need"} you`;
  };

  const remove = async () => {
    if (!ytdlpStore.isBatchFinished(batch().id)) {
      const confirmed = await ask({
        title: `Stop "${batch().title}"?`,
        text: "Songs that aren't in your library yet are discarded. The ones you added stay.",
        confirm: "Stop and discard",
        isDanger: true,
      });
      if (!confirmed) return;
    }
    ytdlpStore.removeBatch(batch().id);
  };

  const RemoveButton = () => {
    const label = () =>
      ytdlpStore.isBatchFinished(batch().id) ? "Remove from list" : "Stop and discard";
    return (
      <button class={iconButton} title={label()} aria-label={label()} onClick={remove}>
        <X size={16} />
      </button>
    );
  };

  return (
    <Show
      when={!isDone()}
      fallback={
        <li class="flex h-16 items-center gap-3 px-4">
          <SongCover src={batch().thumbnail} class="size-10 rounded-md" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-ink">{batch().title}</p>
            <p class="text-xs text-ink-muted">{doneText()}</p>
          </div>
          <Show when={batch().playlistId}>
            {(id) => (
              <button class={quietButton} onClick={() => navigate(`/playlist/${id()}`)}>
                Open playlist
              </button>
            )}
          </Show>
          <RemoveButton />
        </li>
      }
    >
      <li class="rounded-xl border border-line">
        {/* stays in view, as the list can be long. -top-1: past the padding of the page */}
        <div class="sticky -top-1 z-10 flex flex-wrap items-center gap-4 rounded-t-xl border-b border-line bg-canvas p-4">
          <SongCover src={batch().thumbnail} class="size-20 rounded-lg" iconSize={24} />
          <div class="min-w-0 flex-1">
            <h3 class="truncate text-base font-semibold text-ink" title={batch().title}>
              {batch().title}
            </h3>
            <p class="mb-2.5 text-xs text-ink-muted tabular-nums">{progressText()}</p>
            <ProgressBar percent={progress()} />
          </div>
          {/* without the room for it, the button gets a row of its own */}
          <div class="contents @lg:flex @lg:shrink-0 @lg:items-center @lg:gap-1">
            <Show when={!batch().adding}>
              <button
                class={`${primaryButton} order-last w-full @lg:order-none @lg:w-auto`}
                title={isPending() ? "The rest is added when it's downloaded" : undefined}
                onClick={() => ytdlpStore.addAll(batch().id)}
              >
                Add all to library
              </button>
            </Show>
            <RemoveButton />
          </div>
        </div>

        <Show when={batch().blocked}>
          <div class="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
            <p class="text-xs text-warning">
              The site is blocking downloads for now, so the rest is waiting. Try again in a while.
            </p>
            <button class={smallButton} onClick={() => ytdlpStore.resumeBatch(batch().id)}>
              Resume
            </button>
          </div>
        </Show>

        <div class="px-1 py-2">
          <Show when={problems().length > 0}>
            <div class="flex h-9 items-center justify-between gap-2 pl-3 pr-2">
              <h4 class="text-xs font-semibold text-ink">{problemTitle()}</h4>
              <Show when={ytdlpStore.sameSongs(batch().id).length > 1}>
                <button
                  class={quietButton}
                  onClick={() =>
                    ytdlpStore
                      .sameSongs(batch().id)
                      .forEach((j) => ytdlpStore.answerSame(j.id, "keep_mine"))
                  }
                >
                  Keep mine for all {ytdlpStore.sameSongs(batch().id).length}
                </button>
              </Show>
            </div>
            <ul class="mb-2">
              <For each={problems()}>{(job) => <BatchSong job={job} />}</For>
            </ul>
          </Show>

          <Show when={others().length > 0}>
            <div class="flex h-9 items-center gap-2 pl-3 pr-2">
              <h4 class="shrink-0 text-xs font-semibold text-ink">
                {batch().adding ? `${songs(others().length)} left` : songs(others().length)}
              </h4>
              <Show when={!batch().adding && isOpen()}>
                <p class="truncate text-xs text-ink-muted">Click a song to edit it</p>
              </Show>
              <button
                class={`${quietButton} ml-auto flex items-center gap-1.5`}
                aria-expanded={isOpen()}
                onClick={() => setIsOpen(!isOpen())}
              >
                {isOpen() ? "Hide" : "Show and edit"}
                <CaretDown
                  size={12}
                  class={`transition-transform ${isOpen() ? "rotate-180" : ""}`}
                />
              </button>
            </div>
            <Show when={isOpen()}>
              <ul>
                <For each={others()}>{(job) => <BatchSong job={job} />}</For>
              </ul>
            </Show>
          </Show>
        </div>
      </li>
    </Show>
  );
}
