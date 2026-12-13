import { For, Show, type Component } from "solid-js";
import { Trash } from "lucide-solid";

export interface ContextMenuAction {
  label: string;
  icon?: Component<{ size?: number }>;
  onClick: () => void;
}

interface ContextMenuProps {
  show: boolean;
  x: number;
  y: number;
  title?: string;
  deleteLabel?: string; // defaults to "Delete Track"
  actions?: ContextMenuAction[]; // shown above the delete action
  onClose: () => void;
  onDelete: () => void;
}

export default function ContextMenu(props: ContextMenuProps) {
  return (
    <Show when={props.show}>
      <div
        class="fixed z-50 min-w-[160px] bg-[var(--color-surface)] border border-[var(--color-muted)] rounded-lg shadow-2xl py-1 flex flex-col"
        style={{
          top: `${props.y}px`,
          left: `${props.x}px`,
          "max-width": "200px"
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Menu Header */}
        <div class="px-4 py-2 text-xs font-semibold text-[var(--color-tertiary)] border-b border-[var(--color-muted)] truncate">
          {props.title || "Options"}
        </div>

        <For each={props.actions ?? []}>
          {(action) => (
            <button
              onClick={() => {
                action.onClick();
                props.onClose();
              }}
              class="w-full text-left px-4 py-2.5 text-sm flex items-center gap-3 text-[var(--color-content)] hover:bg-[var(--color-muted)] transition-colors cursor-pointer outline-none"
            >
              <Show when={action.icon}>{(Icon) => <Dynamic icon={Icon()} />}</Show>
              <span>{action.label}</span>
            </button>
          )}
        </For>

        {/* Delete Action */}
        <button
          onClick={() => {
            props.onDelete();
            props.onClose();
          }}
          class="w-full text-left px-4 py-2.5 text-sm flex items-center gap-3 text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer outline-none"
        >
          <Trash size={16} />
          <span class="font-medium">{props.deleteLabel ?? "Delete Track"}</span>
        </button>
      </div>
    </Show>
  );
}
function Dynamic(props: { icon: Component<{ size?: number }> }) {
  const Icon = props.icon;
  return <Icon size={16} />;
}
