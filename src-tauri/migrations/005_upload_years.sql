-- The other songs that were downloaded before have only the year their video was uploaded, which
-- can be decades off. No year is better than a wrong one, and new downloads do the same.
-- Those were all mp3, with only the year; what 004 put there is a whole date
DELETE FROM track_tags
WHERE key = 'DATE' AND length(value) = 4
  AND track_id IN (SELECT id FROM tracks WHERE file_format = 'mp3')
  AND track_id IN (SELECT track_id FROM track_tags WHERE key = 'COMMENT' AND value LIKE 'http%');
