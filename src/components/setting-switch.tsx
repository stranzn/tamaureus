import { Show } from "solid-js";

interface Props {
  label: string;
  description?: string;
  checked: boolean;
  onToggle: () => void;
}

// a setting that's on or off. Off it's only an outline, like the dropdowns, so on a long page
// the ones that are on stand out
export default function SettingSwitch(props: Props) {
  return (
    <label class="group flex items-center justify-between gap-4 py-3 cursor-pointer">
      <span class="flex flex-col gap-0.5">
        <span class="text-sm font-medium text-ink">{props.label}</span>
        <Show when={props.description}>
          <span class="text-xs text-pretty text-ink-muted">{props.description}</span>
        </Show>
      </span>

      <button
        type="button"
        role="switch"
        aria-checked={props.checked}
        aria-label={props.label}
        onClick={props.onToggle}
        class="flex items-center w-10 h-5 px-0.5 shrink-0 rounded-lg border transition-colors"
        classList={{
          "bg-accent border-transparent": props.checked,
          "bg-field border-line-strong group-hover:border-ink-muted": !props.checked,
        }}
      >
        <span
          class="w-4 h-3.5 rounded-md transition-[translate,background-color] duration-150 ease-out
            motion-reduce:transition-none"
          classList={{
            "translate-x-4.5 bg-on-accent": props.checked,
            "bg-line-strong group-hover:bg-ink-muted": !props.checked,
          }}
        />
      </button>
    </label>
  );
}
