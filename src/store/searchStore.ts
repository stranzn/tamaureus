import { createMemo, createRoot, createSignal } from "solid-js";
import { albums, tracks } from "./libraryStore";
import { playlists } from "./playlistStore";

// ignores case and accents: "beyonce" finds "Beyoncé"
export const normalize = (text: string) =>
  text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

interface Entry<T> {
  item: T;
  name: string; // decides the order of the results
  text: string; // everything it can be found by
}

const entry = <T>(item: T, name: string, ...others: (string | null | undefined)[]): Entry<T> => ({
  item,
  name: normalize(name),
  text: normalize([name, ...others].filter(Boolean).join(" ")),
});

// how well the name matches, lower is better
const rank = (name: string, query: string) => {
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(` ${query}`)) return 2;
  if (name.includes(query)) return 3;
  return 4; // found by its artist or album
};

// every word has to be somewhere, so "daft one more" finds "One More Time" by Daft Punk
function search<T>(entries: Entry<T>[], query: string): T[] {
  if (!query) return [];
  const words = query.split(/\s+/);
  return entries
    .filter((e) => words.every((word) => e.text.includes(word)))
    .map((e) => ({ item: e.item, rank: rank(e.name, query) }))
    .sort((a, b) => a.rank - b.rank)
    .map((e) => e.item);
}

function createSearchStore() {
  const [query, setQuery] = createSignal("");
  const normalized = createMemo(() => normalize(query()));

  const trackEntries = createMemo(() =>
    tracks().map((t) => entry(t, t.title, t.artist_name, t.album_name)),
  );
  const albumEntries = createMemo(() => albums().map((a) => entry(a, a.title, a.artist_name)));
  const playlistEntries = createMemo(() => playlists().map((p) => entry(p, p.name)));

  const foundTracks = createMemo(() => search(trackEntries(), normalized()));
  const foundAlbums = createMemo(() => search(albumEntries(), normalized()));
  const foundPlaylists = createMemo(() => search(playlistEntries(), normalized()));

  return {
    findAlbums: (text: string) => search(albumEntries(), normalize(text)),
    findPlaylists: (text: string) => search(playlistEntries(), normalize(text)),
    query,
    setQuery,
    hasQuery: () => normalized() !== "",
    foundTracks,
    foundAlbums,
    foundPlaylists,
    nothingFound: () =>
      foundTracks().length + foundAlbums().length + foundPlaylists().length === 0,
  };
}

export const searchStore = createRoot(createSearchStore);
export const { findAlbums, findPlaylists } = searchStore; // for any text, not only what's in the search bar
