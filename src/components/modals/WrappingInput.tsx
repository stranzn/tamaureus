import { createEffect, onCleanup, onMount } from "solid-js";

interface Props {
  label: string;
  value: string;
  onInput: (text: string) => void;
  placeholder?: string;
  class?: string; // replaces the look of the box
  // ids of the suggestions shown with it and of the one picked, for screen readers
  suggestions?: { list?: string; active?: string };
}

const BOX =
  "rounded-lg bg-field border border-line-strong px-4 py-3 text-sm text-ink focus:border-accent focus:ring-accent focus:outline-none transition-colors focus:ring-1";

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
      aria-autocomplete={props.suggestions ? "list" : undefined}
      aria-controls={props.suggestions?.list}
      aria-activedescendant={props.suggestions?.active}
      onKeyDown={(e) => e.key === "Enter" && !e.isComposing && e.preventDefault()}
      onInput={() => {
        // pasted line breaks become spaces
        if (/[\r\n]/.test(field.value)) {
          field.value = field.value.replace(/\s*[\r\n]+\s*/g, " ");
        }
        props.onInput(field.value);
        fit();
      }}
      class={`block w-full resize-none overflow-hidden wrap-anywhere ${props.class ?? BOX}`}
    />
  );
}
