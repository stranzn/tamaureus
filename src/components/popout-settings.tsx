import { createEffect, createSignal, onCleanup, Show } from "solid-js";
import { GearSix } from "./icons";
import SettingSwitch from "./setting-switch";
import {
  blurredCover,
  showQueue,
  toggleBlurredCover,
  toggleShowQueue,
} from "../store/popoutSettings";

// The gear of the popout player. What it opens fills a small window, there's no room below it
export default function PopoutSettings(props: {
  buttonClass: string;
  isSmall: boolean;
  hasRoomForQueue: boolean;
}) {
  let button!: HTMLButtonElement;
  let panel: HTMLDivElement | undefined;
  const [isOpen, setIsOpen] = createSignal(false);

  createEffect(() => {
    if (!isOpen()) return;
    const closeOutside = (e: Event) => {
      const target = e.target as Node;
      if (!panel?.contains(target) && !button.contains(target)) setIsOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setIsOpen(false);
      button.focus();
    };
    window.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("keydown", onKeyDown);
    onCleanup(() => {
      window.removeEventListener("pointerdown", closeOutside, true);
      window.removeEventListener("keydown", onKeyDown);
    });
  });

  return (
    <>
      <button
        ref={button}
        class={`relative z-10 ${props.buttonClass} hover:bg-raised hover:text-ink`}
        onClick={() => setIsOpen(!isOpen())}
        aria-expanded={isOpen()}
        aria-label="Popout player settings"
        title="Settings"
      >
        <GearSix size={14} />
      </button>
      <Show when={isOpen()}>
        <div
          ref={panel}
          role="dialog"
          aria-label="Popout player settings"
          class="fixed flex flex-col overflow-y-auto bg-panel pl-4 [&_label]:py-1.5"
          classList={{
            "inset-px justify-center pr-12": props.isSmall,
            "top-9 right-2 max-h-[calc(100vh-2.75rem)] w-72 rounded-lg border border-line py-1.5 pr-4 shadow-2xl":
              !props.isSmall,
          }}
        >
          <SettingSwitch
            label="Blurred cover as background"
            checked={blurredCover()}
            onToggle={toggleBlurredCover}
          />
          <SettingSwitch
            label="Show the queue"
            description={
              showQueue() && !props.hasRoomForQueue ? "Make the window larger to see it" : undefined
            }
            checked={showQueue()}
            onToggle={toggleShowQueue}
          />
        </div>
      </Show>
    </>
  );
}
