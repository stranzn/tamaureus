import { Router, Route, Navigate } from "@solidjs/router";
import {
  Component,
  lazy,
  createSignal,
  onMount,
  Show,
  createContext,
  useContext,
  JSX,
} from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import RootLayout from "./layouts/root-layout";
import TitleBar from "./components/title-bar";
import MessageWindow from "./components/modals/message-window";
import { tell } from "./store/dialogStore";
import { queueStore } from "./store/queueStore";
import { loadSettings } from "./store/settingsStore";
import { askBeforeQuitting } from "./store/quitStore";
import "./store/waveformStore"; // makes waveforms from the first song on, whatever page is open

// --- Global State Context ---
const AppStateContext = createContext<{
  hasMusicDir: () => boolean;
  setHasMusicDir: (val: boolean) => void;
}>();

export function AppStateProvider(props: { children: JSX.Element }) {
  const [hasMusicDir, setHasMusicDir] = createSignal(false);
  return (
    <AppStateContext.Provider value={{ hasMusicDir, setHasMusicDir }}>
      {props.children}
    </AppStateContext.Provider>
  );
}

export const useAppState = () => useContext(AppStateContext)!;

// --- Lazy Pages ---
const Library = lazy(() => import("./pages/Library"));
const Listen = lazy(() => import("./pages/Listen"));
const Download = lazy(() => import("./pages/Download"));
const Settings = lazy(() => import("./pages/Settings"));
const Playlist = lazy(() => import("./pages/Playlist"));
const Album = lazy(() => import("./pages/Album"));
const Search = lazy(() => import("./pages/Search"));
const Setup = lazy(() => import("./pages/Setup"));

const AppContent: Component = () => {
  const { hasMusicDir, setHasMusicDir } = useAppState();
  const [isReady, setIsReady] = createSignal(false);

  onMount(async () => {
    askBeforeQuitting();

    // something that happened while the app was starting, see lib.rs
    const notice = await invoke<{ title: string; text: string; is_fatal: boolean } | null>(
      "startup_notice",
    ).catch(() => null);
    if (notice?.is_fatal) {
      await tell(notice.title, notice.text, "Close Tamaureus");
      void invoke("quit_now");
      return;
    }
    if (notice) void tell(notice.title, notice.text);

    try {
      const dir = await invoke<string | null>("load_music_dir");
      setHasMusicDir(!!dir);
    } catch (err) {
      console.error("Failed to check music directory:", err);
    } finally {
      setIsReady(true);
    }

    queueStore.restoreFromQueue();
    loadSettings();

  });

  return (
    <div class="flex h-screen flex-col overflow-hidden bg-canvas">
      <Show
        fallback={
          <>
            <TitleBar />
            <div class="flex flex-1 items-center justify-center border-t border-line">Loading…</div>
          </>
        }
        when={isReady()}
      >
        <Router root={RootLayout}>
          <Route path="/setup" component={Setup} />
          <Route
            path="/"
            component={() =>
              hasMusicDir() ? <Library /> : <Navigate href="/setup" />
            }
          />
          <Route
            path="/listen"
            component={() =>
              hasMusicDir() ? <Listen /> : <Navigate href="/setup" />
            }
          />
          <Route
            path="/download"
            component={() =>
              hasMusicDir() ? <Download /> : <Navigate href="/setup" />
            }
          />
          <Route
            path="/settings"
            component={() =>
              hasMusicDir() ? <Settings /> : <Navigate href="/setup" />
            }
          />
          <Route
            path="/search"
            component={() =>
              hasMusicDir() ? <Search /> : <Navigate href="/setup" />
            }
          />
          <Route
            path="/playlist/:id"
            component={() =>
              hasMusicDir() ? <Playlist /> : <Navigate href="/setup" />
            }
          />
          <Route
            path="/album/:id"
            component={() =>
              hasMusicDir() ? <Album /> : <Navigate href="/setup" />
            }
          />
        </Router>
      </Show>
      <MessageWindow />
    </div>
  );
};

const App: Component = () => (
  <AppStateProvider>
    <AppContent />
  </AppStateProvider>
);

export default App;
