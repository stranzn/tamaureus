-- The library, playlists and queue.
--
-- Rules this schema follows, so new features don't need it rebuilt:
--  * a fact is stored once; anything that can be many (artists of a song) is a link table
--  * "unknown" is the absence of a value (NULL / no row), never a fake "Unknown X" row
--  * *_key columns hold the normalized name (see db::name_key) and are what's compared
--  * every tag of a file is kept in track_tags, also the ones the app doesn't use yet

-- ========= Library =========

CREATE TABLE artists (
    id       INTEGER PRIMARY KEY,
    name     TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    added_at INTEGER NOT NULL DEFAULT (unixepoch()),

    CHECK (name_key != '')
);

-- cover art, shared by every song that has the same picture
CREATE TABLE artworks (
    id   INTEGER PRIMARY KEY,
    hash TEXT NOT NULL UNIQUE,                  -- sha256 of data
    mime TEXT NOT NULL,
    data BLOB NOT NULL
);

-- titles aren't unique: "Greatest Hits" exists once per album artist (see db::albums)
CREATE TABLE albums (
    id             INTEGER PRIMARY KEY,
    title          TEXT NOT NULL,
    title_key      TEXT NOT NULL,
    -- 1 = the album artists come from a tag or the user, 0 = guessed from the songs
    artists_tagged BOOLEAN NOT NULL DEFAULT 0,
    added_at       INTEGER NOT NULL DEFAULT (unixepoch()),

    CHECK (title_key != '')
);
CREATE INDEX idx_albums_title ON albums(title_key);

CREATE TABLE album_artists (
    album_id  INTEGER NOT NULL REFERENCES albums(id)  ON DELETE CASCADE,
    artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE RESTRICT,
    position  INTEGER NOT NULL,                 -- 0 = main artist

    PRIMARY KEY (album_id, artist_id)
) WITHOUT ROWID;
CREATE INDEX idx_album_artists_artist ON album_artists(artist_id);

CREATE TABLE tracks (
    id            INTEGER PRIMARY KEY,
    file_path     TEXT NOT NULL UNIQUE,
    title         TEXT NOT NULL,
    -- how the artists are written on the song ("A feat. B"), only for display.
    -- who they are is in track_artists
    artist_credit TEXT NOT NULL DEFAULT '',
    album_id      INTEGER REFERENCES albums(id)   ON DELETE SET NULL,
    disc_number   INTEGER,
    track_number  INTEGER,
    artwork_id    INTEGER REFERENCES artworks(id) ON DELETE SET NULL,
    duration_ms   INTEGER NOT NULL,
    file_format   TEXT NOT NULL,
    file_size     INTEGER NOT NULL,             -- bytes
    added_at      INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_tracks_album   ON tracks(album_id);
CREATE INDEX idx_tracks_artwork ON tracks(artwork_id);

CREATE TABLE track_artists (
    track_id  INTEGER NOT NULL REFERENCES tracks(id)  ON DELETE CASCADE,
    artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE RESTRICT,
    -- 'performer' is who the song is by; leaves room for composers, remixers...
    role      TEXT NOT NULL DEFAULT 'performer',
    position  INTEGER NOT NULL,                 -- order within the role, 0 = main artist

    PRIMARY KEY (track_id, role, artist_id)
) WITHOUT ROWID;
CREATE INDEX idx_track_artists_artist ON track_artists(artist_id);

-- the file's own text tags (GENRE, DATE, BPM, ISRC, LYRICS...), as they were on import.
-- A feature that needs one can read it here, or move it to a real column in a migration
CREATE TABLE track_tags (
    track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    key      TEXT NOT NULL,                     -- Vorbis comment name, upper case
    position INTEGER NOT NULL,                  -- a tag can have several values
    value    TEXT NOT NULL,

    PRIMARY KEY (track_id, key, position)
) WITHOUT ROWID;
CREATE INDEX idx_track_tags_key ON track_tags(key);

-- ========= Playlists =========

CREATE TABLE playlists (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    description TEXT,
    cover_path  TEXT,
    cover_color TEXT,
    is_system   BOOLEAN NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
    updated_at  INTEGER NOT NULL DEFAULT (unixepoch()),

    CHECK (name != '')
);
CREATE UNIQUE INDEX idx_playlists_name_unique_user
ON playlists(name COLLATE NOCASE)
WHERE is_system = 0;

CREATE TABLE playlist_tracks (
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id    INTEGER NOT NULL REFERENCES tracks(id)    ON DELETE CASCADE,
    position    INTEGER NOT NULL,               -- order in playlist (0-based)
    added_at    INTEGER NOT NULL DEFAULT (unixepoch()),

    PRIMARY KEY (playlist_id, track_id),        -- no duplicate tracks
    UNIQUE (playlist_id, position)              -- no overlaps in order
);
CREATE INDEX idx_playlist_tracks_track ON playlist_tracks(track_id);

-- ========= Queue =========

CREATE TABLE queue_items (
    id       INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL UNIQUE,           -- 0 plays first
    sort_key INTEGER NOT NULL DEFAULT 0,        -- the un-shuffled order, to undo shuffle
    added_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX idx_queue_track ON queue_items(track_id);

-- playback state (always exactly one row)
CREATE TABLE queue_state (
    id               INTEGER PRIMARY KEY CHECK (id = 1) NOT NULL,
    current_position INTEGER NOT NULL DEFAULT -1,     -- index in queue_items, -1 = nothing
    repeat_mode      TEXT    NOT NULL DEFAULT 'none', -- 'none', 'one', 'all'
    shuffle_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
    last_updated     INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO queue_state (id) VALUES (1);
