import { onCleanup, onMount, ParentComponent, Show } from "solid-js";
import { useLocation } from "@solidjs/router";
import Menu from "../components/menu";
import Player from "../components/player";
import QueueSidebar from "../components/QueueSidebar";
import SearchBar from "../components/search-bar";
import TitleBar from "../components/title-bar";
import EditSongWindow from "../components/modals/edit-song";
import { mountTheme } from "../components/theme-toggle";
import { sidePanel } from "../store/sidePanelStore";
import { playerStore } from "../store/playerStore";
import { onSpace } from "../utils/keyboard";
import "./index.css";

const RootLayout: ParentComponent = (props) => {
    mountTheme();
    onMount(() => onCleanup(onSpace(playerStore.togglePlay)));
    
    const location = useLocation();
    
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

            {/* relative: in a small window, a side panel goes over the page */}
            <div class="relative flex flex-1 flex-row overflow-hidden">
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