import { A, useLocation } from "@solidjs/router";
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { Books, Headphones, GearSix, DownloadSimple, PushPinSlash } from "./icons";
import { Tooltip } from "@kobalte/core/tooltip";
import ContextMenu from "./context-menu";
import PlaylistCover from "./playlist/PlaylistCover";
import { focusMode } from "../store/focusStore";
import { downloadsWaiting } from "../store/downloadStatus";
import { loadPlaylists, pinnedPlaylists, setPlaylistPinned } from "../store/playlistStore";
import type { Playlist } from "../types/library";

const links = [
  { href: "/", label: "Library", icon: Books },
  { href: "/listen", label: "Listen", icon: Headphones },
  { href: "/download", label: "Download", icon: DownloadSimple },
  { href: "/settings", label: "Settings", icon: GearSix },
];

// Menu items stick out to the right like tabs: up to the menu's edge (w-29) on hover, 12px past it
// when selected. At rest their right side sits 8px inside that edge.
// Goes on an element inside a "group" link. Colours follow "selected" right away, "out" slides
// The selected one is filled halfway between the page and a text field. Not see-through, as the
// line of the page is behind it
const tileClass = (selected: boolean, out: boolean) =>
  `rounded-r-lg border transition-[translate] duration-200 ease-out motion-reduce:transition-none
    group-focus-visible:outline-2 group-focus-visible:-outline-offset-4
    group-focus-visible:outline-accent
    ${out ? "translate-x-5" : "translate-x-0 group-hover:translate-x-2"}
    ${
      selected
        ? "bg-[color-mix(in_oklab,var(--color-canvas),var(--color-field))] border-selected"
        : `bg-canvas group-hover:bg-raised
           border-line group-hover:border-line-strong`
    }`;

export default function Sidebar() {
  const location = useLocation();

  // Opening a page for the first time can freeze the window for longer than the slide takes,
  // which would skip it entirely. A timer can't fire during a freeze, so waiting a moment
  // makes the slide start after it. Without a freeze, the wait is too short to notice
  const [slidOutPath, setSlidOutPath] = createSignal(location.pathname);
  createEffect(
    on(
      () => location.pathname,
      (path) => {
        const timer = setTimeout(() => setSlidOutPath(path), 50);
        onCleanup(() => clearTimeout(timer));
      },
      { defer: true },
    ),
  );

  const [contextMenu, setContextMenu] = createSignal<{ x: number; y: number; playlist: Playlist }>();

  onMount(loadPlaylists);

  return (
    // z-10 keeps the slid-out tiles above the page
    <aside
      class="relative z-10 h-full w-29 shrink-0 flex flex-col
        bg-canvas"
    >
      <nav aria-label="Main" class="shrink-0 flex flex-col gap-2 py-3">
        <For each={links}>
          {({ href, label, icon: Icon }) => {
            const selected = () => location.pathname === href;
            const hasNews = () => href === "/download" && !selected() && downloadsWaiting();
            return (
              // wider than the menu, so its left end stays hidden past the window's edge even
              // when slid out
              <A
                href={href}
                class="group block w-36 h-14 -ml-9 shrink-0 outline-none"
                title={hasNews() ? "Downloaded songs are waiting for you" : undefined}
              >
                <span
                  class={`flex h-full items-center justify-end gap-2 px-2.5 text-sm font-medium
                    ${tileClass(selected(), slidOutPath() === href)}
                    ${
                      selected()
                        ? "text-ink"
                        : "text-ink-muted group-hover:text-ink"
                    }`}
                >
                  {label}
                  <span class="relative shrink-0">
                    <Icon size={16} />
                    <Show when={hasNews()}>
                      <span
                        role="img"
                        aria-label="Downloaded songs are waiting for you"
                        class="absolute -top-1 -right-1 size-2 rounded-full bg-accent ring-2 ring-canvas"
                      />
                    </Show>
                  </span>
                </span>
              </A>
            );
          }}
        </For>
      </nav>

      {/* Playlists: right below the last tab, scroll when they don't fit */}
      <Show when={pinnedPlaylists().length > 0}>
        <div class="mx-2 border-t border-line shrink-0" />
        <nav
          aria-label="Playlists"
          class="menu-playlists flex-1 min-h-0 flex flex-col gap-2 py-3 pl-4.5 overflow-y-auto"
        >
          <For each={pinnedPlaylists()}>
            {(playlist) => {
              const href = `/playlist/${playlist.id}`;
              return (
                <Tooltip placement="right" gutter={26} openDelay={150} closeDelay={0} ignoreSafeArea>
                  <Tooltip.Trigger
                    as={A}
                    href={href}
                    aria-label={playlist.name}
                    onContextMenu={(e: MouseEvent) => {
                      e.preventDefault();
                      setContextMenu({ x: e.clientX, y: e.clientY, playlist });
                    }}
                    class={`block size-20 shrink-0 rounded-lg overflow-hidden border
                      focus-visible:outline-2 focus-visible:-outline-offset-4
                      focus-visible:outline-accent
                      ${
                        location.pathname === href
                          ? "border-selected ring-1 ring-selected"
                          : "border-line hover:border-line-strong"
                      }`}
                  >
                    <PlaylistCover
                      coverUrl={playlist.cover_url}
                      covers={playlist.covers}
                      class="w-full h-full"
                    />
                  </Tooltip.Trigger>
                  {/* it would cover the right-click menu, and stay behind in focus mode */}
                  <Show when={!contextMenu() && !focusMode()}>
                    {/* in a portal, as the scroll area would cut it off */}
                    <Tooltip.Portal>
                      <Tooltip.Content
                        class="z-50 max-w-64 px-3 py-2 pointer-events-none shadow-lg
                          rounded-lg bg-panel border border-line"
                      >
                        <p class="text-sm font-medium break-words text-ink">
                          {playlist.name}
                        </p>
                        <p class="mt-0.5 text-xs text-ink-muted">
                          {playlist.track_count} {playlist.track_count === 1 ? "song" : "songs"}
                        </p>
                      </Tooltip.Content>
                    </Tooltip.Portal>
                  </Show>
                </Tooltip>
              );
            }}
          </For>
        </nav>
      </Show>

      <ContextMenu
        show={!!contextMenu()}
        x={contextMenu()?.x ?? 0}
        y={contextMenu()?.y ?? 0}
        title={contextMenu()?.playlist.name}
        actions={[
          {
            label: "Unpin",
            icon: PushPinSlash,
            onClick: () => setPlaylistPinned(contextMenu()!.playlist.id, false),
          },
        ]}
        onClose={() => setContextMenu(undefined)}
      />
    </aside>
  );
}
