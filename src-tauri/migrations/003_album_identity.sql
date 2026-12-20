-- An album used to be looked up by its title + the artist of the SONG, so one album with
-- several artists (compilations, features) was split into one row per artist.
-- albums.artist_id is the ALBUM artist from now on. This migration merges the rows that
-- were split and makes exact duplicates impossible.

-- 1 = the album artist came from a file's "album artist" tag (or the user typed it),
-- 0 = it was guessed from the first song
ALTER TABLE albums ADD COLUMN artist_tagged BOOLEAN NOT NULL DEFAULT 0;

-- song order inside the album; NULL when the file doesn't say
ALTER TABLE tracks ADD COLUMN track_number INTEGER;
ALTER TABLE tracks ADD COLUMN disc_number  INTEGER;

CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album_id);

INSERT OR IGNORE INTO artists (name) VALUES ('Various Artists');

-- albums whose songs were all removed were never cleaned up (1 = Unknown Album)
DELETE FROM albums WHERE id != 1 AND id NOT IN (SELECT album_id FROM tracks);

-- same title = same album; the oldest row is kept. "Unknown Album" rows end up in row 1
CREATE TEMP TABLE album_merge AS
SELECT
    al.id,
    al.artist_id,
    lower(ar.name) AS artist,
    MIN(al.id) OVER (PARTITION BY lower(trim(al.title))) AS keep_id
FROM albums al
JOIN artists ar ON ar.id = al.artist_id;

-- the artist all rows share ("X" for "X" and "X feat. Y"), otherwise Various Artists
CREATE TEMP TABLE album_merge_artist AS
SELECT
    base.keep_id,
    CASE
        WHEN EXISTS (
            SELECT 1 FROM album_merge m
            WHERE m.keep_id = base.keep_id
              AND substr(m.artist, 1, length(base.artist)) != base.artist
        )
        THEN (SELECT id FROM artists WHERE name = 'Various Artists')
        ELSE base.artist_id
    END AS artist_id
FROM (
    SELECT keep_id, artist, artist_id,
           ROW_NUMBER() OVER (PARTITION BY keep_id ORDER BY length(artist), id) AS rank,
           COUNT(*)     OVER (PARTITION BY keep_id) AS members
    FROM album_merge
) base
WHERE base.rank = 1 AND base.members > 1 AND base.keep_id != 1;

UPDATE tracks
SET album_id = (SELECT keep_id FROM album_merge WHERE album_merge.id = tracks.album_id)
WHERE album_id IN (SELECT id FROM album_merge WHERE id != keep_id);

DELETE FROM albums WHERE id IN (SELECT id FROM album_merge WHERE id != keep_id);

UPDATE albums
SET artist_id = (SELECT artist_id FROM album_merge_artist WHERE keep_id = albums.id)
WHERE id IN (SELECT keep_id FROM album_merge_artist);

DROP TABLE album_merge_artist;
DROP TABLE album_merge;

-- the same title can still exist under different album artists ("Greatest Hits")
CREATE UNIQUE INDEX IF NOT EXISTS idx_albums_title_artist
ON albums(title COLLATE NOCASE, artist_id);
