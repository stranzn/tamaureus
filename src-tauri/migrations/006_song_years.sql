-- The year a song was released can be edited, so it's a column now and not only a tag of the
-- file. NULL = unknown.
--
-- upload_year is when a downloaded song was put online: shown as that when there's no release
-- year, and never mixed up with it, as a video can be decades newer than its song
ALTER TABLE tracks ADD COLUMN release_year INTEGER;
ALTER TABLE tracks ADD COLUMN upload_year  INTEGER;

UPDATE tracks SET release_year = (
    SELECT NULLIF(CAST(substr(value, 1, 4) AS INTEGER), 0) FROM track_tags
    WHERE track_id = tracks.id AND key IN ('DATE', 'YEAR')
    ORDER BY key LIMIT 1
);
