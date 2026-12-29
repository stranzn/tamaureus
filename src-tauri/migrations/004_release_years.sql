-- Downloaded songs had the date their video was uploaded. For official songs on YouTube the
-- release date is in the description, so take it from there. New downloads have the right one
UPDATE track_tags
SET value = (
    SELECT substr(d.value, instr(d.value, 'Released on: ') + 13, 10)
    FROM track_tags d
    WHERE d.track_id = track_tags.track_id AND d.key = 'DESCRIPTION'
      AND d.value GLOB 'Provided to YouTube by*Released on: [12][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
)
WHERE key = 'DATE' AND EXISTS (
    SELECT 1 FROM track_tags d
    WHERE d.track_id = track_tags.track_id AND d.key = 'DESCRIPTION'
      AND d.value GLOB 'Provided to YouTube by*Released on: [12][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'
);
