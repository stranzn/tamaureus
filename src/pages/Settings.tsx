import ThemeToggle from "../components/theme-toggle";
import DeleteFilesToggle from "../components/delete-file-toggle";

export default function Settings() {
    
    return(
        <div class="pl-4 pr-4 max-w-2xl">
            <h1 class="text-2xl font-bold pt-4 text-ink">Settings</h1>
            <ThemeToggle />
            <DeleteFilesToggle />
        </div>
    );
}