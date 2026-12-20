import { createEffect, onCleanup, onMount } from "solid-js";

interface Props {
  label: string;
  value: string;
  onInput: (text: string) => void;
  placeholder?: string;
}

// A text field for one line of text that wraps and grows instead of hiding a long name.
// <input> can't wrap, so this is a <textarea> without line breaks
export default function WrappingInput(props: Props) {
  let field!: HTMLTextAreaElement;

  const fit = () => {
    field.style.height = "auto";
    // scrollHeight doesn't include the borders
    field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
  };

  onMount(() => {
    // also runs once at the start, and when the window gets narrower
    let width = -1;
    const observer = new ResizeObserver(() => {
      if (field.offsetWidth === width) return;
      width = field.offsetWidth;
      fit();
    });
    observer.observe(field);
    onCleanup(() => observer.disconnect());
  });

  createEffect(() => {
    field.value = props.value;
    fit();
  });

  return (
    <textarea
      ref={field}
      rows={1}
      aria-label={props.label}
      placeholder={props.placeholder}
      onKeyDown={(e) => e.key === "Enter" && !e.isComposing && e.preventDefault()}
      onInput={() => {
        // pasted line breaks become spaces
        if (/[\r\n]/.test(field.value)) {
          field.value = field.value.replace(/\s*[\r\n]+\s*/g, " ");
        }
        props.onInput(field.value);
        fit();
      }}
      class="block w-full resize-none overflow-hidden wrap-anywhere rounded-lg bg-black/20 border px-4 py-3 text-sm text-content placeholder-secondary focus:bg-black/40 focus:outline-none transition-colors duration-300 focus:ring-1"
      style={{
        "--tw-ring-color": "var(--accent-ui)",
        "border-color": "var(--accent-ui)",
      }}
    />
  );
}
