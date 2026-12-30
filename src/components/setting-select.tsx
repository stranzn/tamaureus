import { For } from "solid-js";
import { CaretDown } from "./icons";

interface Props {
  label: string;
  description: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}

// a setting with a dropdown to pick one of its options
export default function SettingSelect(props: Props) {
  return (
    <label class="flex items-center justify-between gap-4 py-3 cursor-pointer">
      <span class="flex flex-col gap-0.5">
        <span class="text-sm font-medium text-ink">{props.label}</span>
        <span class="text-xs text-pretty text-ink-muted">{props.description}</span>
      </span>

      {/* keeps the arrow on the select */}
      <div class="relative shrink-0">
        <select
          value={props.value}
          onChange={(e) => props.onChange(e.currentTarget.value)}
          class="
            appearance-none cursor-pointer w-36 h-8
            pl-3 pr-9 rounded-lg text-sm
            bg-field 
            text-ink 
            border border-line hover:border-line-strong
            focus:border-accent focus:outline-none
            transition-colors
          "
        >
          <For each={props.options}>
            {(item) => (
              // selected: the options can change, ex. when a theme gets another name
              <option value={item.value} selected={item.value === props.value}>
                {item.label}
              </option>
            )}
          </For>
        </select>

        <div class="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3 text-ink-muted">
          <CaretDown size={16} />
        </div>
      </div>
    </label>
  );
}
