// for a row that acts as a button but can't be a <button>, as it's draggable or has buttons in
// it: Enter and Space do what a click does. Not when they're pressed on a button inside the row
export function onActivate(e: KeyboardEvent, action: () => void) {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault(); // Space would scroll
  action();
}
