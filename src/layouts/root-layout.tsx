import { onCleanup, onMount, ParentComponent, Show } from "solid-js";
import { useLocation, useNavigate } from "@solidjs/router";
import { listen } from "@tauri-apps/api/event";
import Menu from "../components/menu";
import Player from "../components/player";
import QueueSidebar from "../components/QueueSidebar";
import SearchBar from "../components/search-bar";
import TitleBar from "../components/title-bar";
import EditSongWindow from "../components/modals/edit-song";
import { sidePanel } from "../store/sidePanelStore";
import { playerStore } from "../store/playerStore";
import { hasDialog } from "../store/dialogStore";
import { onSpace } from "../utils/keyboard";
import { isMac } from "../utils/platform";
import "./index.css";

const RootLayout: ParentComponent = (props) => {
    onMount(() => onCleanup(onSpace(playerStore.togglePlay)));
    
    const location = useLocation();
    const navigate = useNavigate();

    // Cmd+, comes from the menu of macOS, see window.rs
    const openSettings = () => {
        if (!hasDialog()) navigate("/settings");
    };
    onMount(() => {
        const listening = listen("open_settings", openSettings);
        onCleanup(() => void listening.then((stop) => stop()));

        if (isMac) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (!e.ctrlKey || e.shiftKey || e.altKey || e.key !== ",") return;
            e.preventDefault();
            openSettings();
        };
        document.addEventListener("keydown", onKeyDown);
        onCleanup(() => document.removeEventListener("keydown", onKeyDown));
    });
    
    // Check if the current route is the setup page
    const isSetup = () => location.pathname === "/setup";

    return (
        <div class="h-screen flex flex-col overflow-hidden">
            {/* here and not in App, as the search opens pages and needs the router for it */}
            <TitleBar>
                <Show when={!isSetup()}>
                    <SearchBar />
                </Show>
            </TitleBar>

            <div class="flex flex-1 flex-row overflow-hidden">
                {/* 1. Hide the Menu if we are in Setup */}
                <Show when={!isSetup()}>
                    <Menu />
                </Show>
                
                {/* relative: the blurred covers of the album and playlist pages fill it */}
                <main 
                    class="relative flex-1 bg-canvas text-ink overflow-y-auto"
                    classList={{
                        "pl-6 pt-6": !isSetup(),
                        "flex items-center justify-center": isSetup() // Center the setup content
                    }}
                >
                    {props.children}
                </main>

                {/* Queue sidebar — hidden in Setup, renders nothing when closed */}
                <Show when={!isSetup()}>
                    <Show when={sidePanel()} fallback={<QueueSidebar />}>
                        {(panel) => panel().render()}
                    </Show>
                </Show>
            </div>

            {/* 3. Hide the Player if we are in Setup */}
            <Show when={!isSetup()}>
                <div>
                    <Player />
                </div>
                <EditSongWindow />
            </Show>

        </div>
    );
}

export default RootLayout;