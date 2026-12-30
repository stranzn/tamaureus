import { createEffect, createSignal, For, onCleanup, Show, type JSX } from "solid-js";
import { invoke } from "@tauri-apps/api/core";
import AlbumInput from "./AlbumInput";
import ArtistInput from "./ArtistInput";
import WrappingInput from "./WrappingInput";
import { textField } from "../text-field";
import { albums } from "../../store/libraryStore";
import { cleanCredit, splitCredit } from "../../utils/artists";
import type { Album, AlbumMatch, ArtistCredit } from "../../types/library";

// what can be changed about a song
export interface SongFields {
  title: string;
  artist: string; // as written, ex. "A feat. B"
  artists: string[]; // the names, if the source lists them separately
  album: string;
  album_artist: string | null;
  album_artists: string[];
  release_year: number | null; // null = unknown
  // which of the albums with the same title it belongs to: null = none of them,
  // undefined = not chosen yet
  album_id?: number | null;
}

interface Options {
  active: () => boolean; // whether the fields are shown
  // choose the first of the suggested albums, instead of leaving the choice open
  preselectAlbum?: boolean;
  // for a song that's in the library already
  trackId?: number;
  currentAlbumId?: number | null;
  // what the user changed, not what was loaded
  onEdit?: (changed: Partial<SongFields>) => void;
  forAll?: ForAll;
}

// for one of several songs: the choice between albums with the same title can go for all of them
interface ForAll {
  label: () => string | null; // null = there are no others
  always?: boolean; // goes for all of them without asking
  initial: boolean;
  onChoose: (id: number | null, albums: number[], forAll: boolean) => void;
}

// The title, artists, album and release year of a song that's being added or edited, and which album in the
// library they lead to. For the windows that do that and the edit panel of downloads
export function createSongDetails(options: Options) {
  const [title, setTitle] = createSignal("");
  const [artists, setArtists] = createSignal<ArtistCredit[]>([]);
  const [artistDraft, setArtistDraft] = createSignal("");
  // how the artists are written on the song; follows the tags once they're edited
  const [credit, setCredit] = createSignal("");
  const [album, setAlbum] = createSignal("");
  // from the file or download. Not a field: only shown, and changed, with the album match
  const [albumArtist, setAlbumArtist] = createSignal("");
  const [albumArtists, setAlbumArtists] = createSignal<string[]>([]);
  const [albumMatch, setAlbumMatch] = createSignal<AlbumMatch>({ status: "none" });
  // suggested album to join; null = keep this song in an album of its own
  const noChoice = options.preselectAlbum ? null : undefined;
  const [joinAlbumId, setJoinAlbumId] = createSignal<number | null | undefined>(noChoice);

  const [year, setYear] = createSignal<number | null>(null);
  const [yearText, setYearText] = createSignal(""); // may not be a year yet
  // of a download. Only offered as the release year: it can be decades later
  const [uploadYear, setUploadYear] = createSignal<number | null>(null);

  const artistFields = () => ({ artist: credit(), artists: artists().map((a) => a.name) });
  const albumFields = () => ({
    album: album(),
    album_artist: albumArtist().trim() || null,
    album_artists: albumArtists(),
    album_id: joinAlbumId(),
  });

  // saving waits for this, so it never sees half-loaded artists
  let artistsPending: Promise<void> = Promise.resolve();
  let loaded = 0;
  // the song's own album artist, while a picked album has replaced it
  let replacedAlbumArtist: { credit: string; names: string[] } | null = null;
  let choiceLoaded = false; // the album was chosen before, so it isn't reset

  const load = (song: SongFields & { upload_year?: number | null }) => {
    setYear(song.release_year);
    setYearText(String(song.release_year ?? ""));
    setUploadYear(song.upload_year ?? null);
    setTitle(song.title);
    setArtistDraft("");
    setCredit(song.artist);
    setAlbum(song.album);
    setAlbumArtist(song.album_artist ?? "");
    setAlbumArtists(song.album_artists);
    setJoinAlbumId(song.album_id === undefined ? noChoice : song.album_id);
    choiceLoaded = song.album_id !== undefined;
    replacedAlbumArtist = null;

    const id = ++loaded;
    setArtists([]);
    artistsPending = splitCredit(song.artist, song.artists).then((found) => {
      if (id !== loaded) return;
      setArtists(found);
      setCredit(cleanCredit(song.artist, song.artists, found));
    });
  };

  const changeTitle = (text: string) => {
    setTitle(text);
    options.onEdit?.({ title: text });
  };

  // the last whole year counts, until there's another one or none
  const changeYear = (text: string) => {
    const digits = text.replace(/\D/g, "").slice(0, 4);
    setYearText(digits);
    if (yearProblem()) return;
    setYear(digits ? Number(digits) : null);
    options.onEdit?.({ release_year: year() });
  };
  const yearProblem = () =>
    /^([1-9]\d{3})?$/.test(yearText()) ? null : "The release year needs 4 digits, like 1987";

  // written: how they're credited, if that isn't just their names
  const changeArtists = (next: ArtistCredit[], written?: string) => {
    const seen = new Set<string>();
    const unique = next.filter((a) => {
      const key = a.name.toLowerCase();
      return !seen.has(key) && seen.add(key);
    });
    setArtists(unique);
    setCredit(written ?? unique.map((a) => a.name).join(", "));
    options.onEdit?.(artistFields());
  };

  const commitArtistDraft = () => {
    const text = artistDraft().trim();
    setArtistDraft("");
    if (text) {
      artistsPending = artistsPending.then(async () => {
        const found = await splitCredit(text);
        changeArtists([...artists(), ...found]);
      });
    }
    return artistsPending;
  };

  const removeArtist = (index: number) => changeArtists(artists().filter((_, i) => i !== index));

  // same artists as written, only linked separately: the credit stays
  const splitArtist = (index: number) =>
    changeArtists(
      artists().flatMap((a, i) =>
        i === index ? a.parts.map((name) => ({ name, parts: [] })) : [a],
      ),
      credit(),
    );

  const restoreAlbumArtist = () => {
    if (!replacedAlbumArtist) return;
    setAlbumArtist(replacedAlbumArtist.credit);
    setAlbumArtists(replacedAlbumArtist.names);
    replacedAlbumArtist = null;
  };

  const changeAlbum = (text: string) => {
    restoreAlbumArtist();
    setAlbum(text);
    if (!options.preselectAlbum) setJoinAlbumId(undefined); // it was about another title
    options.onEdit?.(albumFields());
  };

  // An album picked from the suggestions. The match goes by title and album artist, so one
  // on the song that says otherwise would lead to a different album than the picked one
  const pickAlbum = (picked: Album) => {
    restoreAlbumArtist();
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const shareTitle = albums().filter((a) => same(a.title, picked.title)).length > 1;
    if ((albumArtist() || shareTitle) && !same(albumArtist(), picked.artist_name)) {
      replacedAlbumArtist = { credit: albumArtist(), names: albumArtists() };
      setAlbumArtist(shareTitle ? picked.artist_name : "");
      setAlbumArtists([]);
    }
    setAlbum(picked.title);
    setJoinAlbumId(picked.id);
    options.onEdit?.(albumFields());
  };

  const [isForAll, setIsForAll] = createSignal(options.forAll?.initial ?? false);
  const chooseAlbum = (id: number | null) => {
    setJoinAlbumId(id);
    const match = albumMatch();
    if (options.forAll && match.status === "suggested") {
      const { always, label } = options.forAll;
      const all = always || (isForAll() && label() !== null);
      options.forAll.onChoose(id, match.albums.map((a) => a.id), all);
    } else options.onEdit?.({ album_id: id });
  };
  const toggleForAll = (on: boolean) => {
    setIsForAll(on);
    const chosen = joinAlbumId();
    if (chosen !== undefined) chooseAlbum(chosen);
  };

  const changeAlbumArtist = (text: string) => {
    replacedAlbumArtist = null; // the user's own choice stays
    setAlbumArtist(text);
    setAlbumArtists([]);
    options.onEdit?.(albumFields());
  };

  // ask the backend which album these fields lead to. The user's choice is kept while it's
  // still among the suggestions
  let lookup = 0;
  const lookUpAlbum = async () => {
    const id = ++lookup;
    const suggestedIds = () => {
      const match = albumMatch();
      return match.status === "suggested" ? match.albums.map((a) => a.id).join() : "";
    };
    try {
      const match = await invoke<AlbumMatch>("find_album_match", {
        title: album(),
        artists: artists().map((a) => a.name),
        albumArtist: albumArtist() || null,
        albumArtists: albumArtists(),
        trackId: options.trackId ?? null,
      });
      if (id !== lookup) return; // the fields changed in the meantime
      const before = suggestedIds();
      setAlbumMatch(match);
      if (suggestedIds() === before) return;

      const suggested = match.status === "suggested" ? match.albums : [];
      if (suggested.length > 0) {
        const keep =
          suggested.some((a) => a.id === joinAlbumId()) || (choiceLoaded && joinAlbumId() === null);
        choiceLoaded = false;
        if (keep) return;
      }
      setJoinAlbumId(options.preselectAlbum ? (suggested[0]?.id ?? null) : undefined);
    } catch (err) {
      console.error("Album lookup failed:", err);
    }
  };

  createEffect(() => {
    if (!options.active()) {
      lookup++;
      setAlbumMatch({ status: "none" });
      setJoinAlbumId(noChoice);
      return;
    }
    album(), artists(), albumArtist(); // look again when one of these changes
    const timer = setTimeout(lookUpAlbum, 200);
    onCleanup(() => clearTimeout(timer));
  });

  const values = (): SongFields => ({
    title: title(),
    ...artistFields(),
    ...albumFields(),
    album_id: joinAlbumId() ?? null,
    release_year: year(),
  });

  return {
    title,
    artists,
    artistDraft,
    credit,
    album,
    albumArtist,
    albumMatch,
    year,
    yearText,
    yearProblem,
    uploadYear,
    joinAlbumId,
    currentAlbumId: options.currentAlbumId,
    forAllLabel: () => (options.forAll?.always ? null : options.forAll?.label()) ?? null,
    isForAll,
    toggleForAll,
    load,
    values,
    changeTitle,
    changeYear,
    setArtistDraft,
    commitArtistDraft,
    removeArtist,
    splitArtist,
    changeAlbum,
    pickAlbum,
    chooseAlbum,
    changeAlbumArtist,
    lookUpAlbum,
  };
}

type SongDetails = ReturnType<typeof createSongDetails>;

const songCount = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

// the same in every place where a song is added or edited
export function SongFieldsForm(props: { details: SongDetails }) {
  const details = props.details;
  const [isTypingYear, setIsTypingYear] = createSignal(false);

  return (
    <div class="@container space-y-5">
      <Field label="Title">
        <WrappingInput
          label="Title"
          value={details.title()}
          onInput={details.changeTitle}
          placeholder="Title"
        />
      </Field>

      <Field label="Artist">
        <ArtistInput
          artists={details.artists()}
          draft={details.artistDraft()}
          onDraftChange={details.setArtistDraft}
          onCommit={details.commitArtistDraft}
          onRemove={details.removeArtist}
          onSplit={details.splitArtist}
        />
      </Field>

      {/* The album and its year next to each other, and what there is to say about them below.
          Without the room for that, each has its own below it */}
      <div class="grid grid-cols-1 items-start gap-x-3 gap-y-2 @xs:grid-cols-[minmax(0,1fr)_7rem]">
        <Field label="Album">
          <AlbumInput
            value={details.album()}
            onInput={details.changeAlbum}
            onPick={details.pickAlbum}
          />
        </Field>
        <div class="order-2 mt-3 @xs:order-none @xs:mt-0">
          <Field label="Release year">
            <input
              type="text"
              inputmode="numeric"
              aria-label="Release year"
              value={details.yearText()}
              onInput={(e) => {
                details.changeYear(e.currentTarget.value);
                e.currentTarget.value = details.yearText(); // without what isn't a number
              }}
              onFocus={() => setIsTypingYear(true)}
              onBlur={() => setIsTypingYear(false)}
              placeholder="Unknown"
              class={`${textField} block w-28 px-4 py-3 text-sm tabular-nums`}
            />
          </Field>
        </div>
        <div class="order-1 space-y-2 empty:hidden @xs:order-none @xs:col-span-2">
          <AlbumMatchInfo details={details} />
        </div>
        <div class="order-3 space-y-1 empty:hidden @xs:order-none @xs:col-span-2">
          <YearInfo details={details} isTyping={isTypingYear()} />
        </div>
      </div>
    </div>
  );
}

// not a <label>: the artists are more than one field. Each field has its name as aria-label
function Field(props: { label: string; children: JSX.Element }) {
  let box!: HTMLDivElement;
  return (
    <div ref={box}>
      <p
        class="mb-1.5 text-xs font-semibold text-ink"
        aria-hidden="true"
        onClick={() => box.querySelector<HTMLElement>("input, textarea")?.focus()}
      >
        {props.label}
      </p>
      {props.children}
    </div>
  );
}

function YearInfo(props: { details: SongDetails; isTyping: boolean }) {
  const details = props.details;
  return (
    <>
      <Show when={!props.isTyping && details.yearProblem()}>
        <p class="text-xs text-danger">{details.yearProblem()}</p>
      </Show>
      <Show when={!details.yearText() && details.uploadYear()}>
        {(uploaded) => (
          <p class="text-xs text-ink-muted">
            Only the upload year is known, {uploaded()}.{" "}
            <button
              type="button"
              onClick={() => details.changeYear(String(uploaded()))}
              class="text-accent underline underline-offset-2 hover:text-accent-hover"
            >
              Use {uploaded()}
            </button>
          </p>
        )}
      </Show>
    </>
  );
}

// where the song ends up, and the question which album it belongs to when that's unclear
function AlbumMatchInfo(props: { details: SongDetails }) {
  const details = props.details;
  const [editingAlbumArtist, setEditingAlbumArtist] = createSignal(false);

  const existing = () => {
    const match = details.albumMatch();
    return match.status === "existing" ? match.album : null;
  };
  const suggested = () => {
    const match = details.albumMatch();
    return match.status === "suggested" ? match.albums : null;
  };

  const Choice = (choice: { id: number | null; children: JSX.Element }) => (
    <label class="flex items-center gap-2 cursor-pointer text-ink">
      <input
        type="radio"
        name="album-choice"
        checked={details.joinAlbumId() === choice.id}
        onChange={() => details.chooseAlbum(choice.id)}
        class="shrink-0"
      />
      <span class="min-w-0 wrap-anywhere">{choice.children}</span>
    </label>
  );

  return (
    <>
      <Show when={existing() || details.albumMatch().status === "new"}>
        <p class="text-xs text-ink-muted wrap-anywhere">
          <Show
            when={existing()}
            fallback={
              <>
                New album by{" "}
                {details.albumArtist().trim() || details.credit() || "an unknown artist"}.{" "}
              </>
            }
          >
            {(match) => (
              <>
                {match().id === details.currentAlbumId ? "On" : "Goes into"} "{match().title}" by {match().artist_name || "an unknown artist"} (
                {songCount(match().track_count)}).{" "}
              </>
            )}
          </Show>
          <Show when={!editingAlbumArtist()}>
            <button
              type="button"
              onClick={() => setEditingAlbumArtist(true)}
              class="text-accent underline underline-offset-2 hover:text-accent-hover"
            >
              Change
            </button>
          </Show>
        </p>
      </Show>
      <Show when={suggested()}>
        {(albums) => (
          <div class="space-y-2 rounded-lg border border-line bg-field p-3 text-xs">
            <p class="text-ink-muted">
              You already have an album with this title. Is this song part of it?
            </p>
            <For each={albums()}>
              {(a) => (
                <Choice id={a.id}>
                  Yes, add it to "{a.title}" by {a.artist_name} ({songCount(a.track_count)})
                </Choice>
              )}
            </For>
            <Choice id={null}>No, it's a different album</Choice>
            <Show when={details.forAllLabel()}>
              {(label) => (
                <label class="flex items-center gap-2 border-t border-line pt-2 cursor-pointer text-ink">
                  <input
                    type="checkbox"
                    checked={details.isForAll()}
                    onChange={(e) => details.toggleForAll(e.currentTarget.checked)}
                    class="shrink-0 accent-accent"
                  />
                  <span class="min-w-0">{label()}</span>
                </label>
              )}
            </Show>
          </div>
        )}
      </Show>
      <Show when={editingAlbumArtist() && details.albumMatch().status !== "none"}>
        <label class="flex items-center gap-2 text-xs text-ink-muted">
          <span class="shrink-0">The album is by</span>
          <input
            type="text"
            list="library-artists"
            value={details.albumArtist()}
            ref={(el) => queueMicrotask(() => el.focus())}
            onInput={(e) => details.changeAlbumArtist(e.currentTarget.value)}
            placeholder={details.credit() || "Album artist"}
            class={`${textField} flex-1 min-w-0 px-2 py-1.5`}
          />
        </label>
      </Show>
    </>
  );
}
