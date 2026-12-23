import ThemeToggle from "../components/theme-toggle";
import DeleteFilesToggle from "../components/delete-file-toggle";

export default function Settings() {
  return (
    <main class="h-full px-6 py-5 overflow-y-auto pb-32">
      <h1 class="text-2xl font-bold text-ink">Settings</h1>

      <div class="max-w-2xl">
        <h2 class="mt-8 text-base font-semibold text-ink">Appearance</h2>
        <ThemeToggle />

        <h2 class="mt-8 text-base font-semibold text-ink">Library</h2>
        <DeleteFilesToggle />
      </div>
    </main>
  );
}
