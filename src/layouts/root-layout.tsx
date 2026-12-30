import { onCleanup, onMount, ParentComponent, Show } from "solid-js";
import { useLocation, useNavigate } from "@solidjs/router";
import { listen } from "@tauri-apps/api/event";
import FocusBar from "../components/focus-bar";
import Menu from "../components/menu";
import Player from "../components/player";
import QueueSidebar from "../components/QueueSidebar";
import SearchBar from "../components/search-bar";
import ThemeEditor from "../components/theme-editor";
import TitleBar from "../components/title-bar";
import EditSongWindow from "../components/modals/edit-song";
import { corner } from "../store/cornerStore";
import { focusMode } from "../store/focusStore";
import { sidePanel } from "../store/sidePanelStore";
import { isEditingTheme } from "../store/themeStore";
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

    // the lines between the title bar, menu and page. In focus mode those bars are gone, so no
    // lines either
    const hasMenuLine = () => !focusMode() && !isSetup();
    const isCurved = () => hasMenuLine() && corner() === "curved";

    return (
        <div class="h-screen flex flex-col overflow-hidden">
            {/* here and not in App, as the search opens pages and needs the router for it */}
            <FocusBar side="top" class="relative z-40">
                <TitleBar>
                    <Show when={!isSetup()}>
                        <SearchBar />
                    </Show>
                </TitleBar>
            </FocusBar>

            <div
                class="flex flex-1 flex-row overflow-hidden"
                classList={{ "border-t border-line": !focusMode() && !isCurved() }}
            >
                {/* 1. Hide the Menu if we are in Setup */}
                <Show when={!isSetup()}>
                    <FocusBar side="left" class="relative z-10">
                        <Menu />
                    </FocusBar>
                </Show>
                
                {/* The page and the queue */}
                <div
                    class="flex flex-1 min-w-0 overflow-hidden"
                    classList={{
                        "border-l border-line": hasMenuLine(),
                        "border-t rounded-tl-xl": isCurved(),
                    }}
                >
                    {/* relative: the blurred covers of the album and playlist pages fill it */}
                    <main 
                        class="relative flex-1 text-ink overflow-y-auto"
                        classList={{
                            "pl-6 pt-6": !isSetup(),
                            "flex items-center justify-center": isSetup() // Center the setup content
                        }}
                    >
                        {props.children}
                    </main>

                    {/* Queue sidebar — hidden in Setup, renders nothing when closed */}
                    <Show when={!isSetup()}>
                        <FocusBar side="right">
                            <Show
                                when={sidePanel()}
                                fallback={
                                    <Show when={isEditingTheme()} fallback={<QueueSidebar />}>
                                        <ThemeEditor />
                                    </Show>
                                }
                            >
                                {(panel) => panel().render()}
                            </Show>
                        </FocusBar>
                    </Show>
                </div>
            </div>

            {/* 3. Hide the Player if we are in Setup */}
            <Show when={!isSetup()}>
                <FocusBar side="bottom">
                    <Player />
                </FocusBar>
                <EditSongWindow />
            </Show>

        </div>
    );
}

export default RootLayout;