const TEXT_FIELD = "textarea, [contenteditable], input:not([type=range], [type=checkbox], [type=radio], [type=button])";

// The browser's own right-click menu has "Reload" and "Back" in it, which an app doesn't. It
// stays where it helps with text: in fields, and on something selected
export function hideBrowserMenu() {
  window.addEventListener("contextmenu", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const selection = window.getSelection();
    const onSelection =
      !!target && !!selection && !selection.isCollapsed && selection.containsNode(target, true);
    if (!target?.closest(TEXT_FIELD) && !onSelection) e.preventDefault();
  });
}
