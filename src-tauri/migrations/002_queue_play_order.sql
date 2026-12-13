-- The queue used to be stored in reverse (the next song had the LOWER position).
-- From now on position 0 plays first and current_position points at the playing song.
-- This migration flips existing queues to the new order so nobody's saved queue plays
-- backwards, and adds sort_key: the un-shuffled order, used to undo shuffle.

ALTER TABLE queue_items ADD COLUMN sort_key INTEGER NOT NULL DEFAULT 0;

-- new position = rank counted from the old end. positions can have gaps, so rank them first
CREATE TEMP TABLE queue_reorder AS
SELECT id, ROW_NUMBER() OVER (ORDER BY position DESC) - 1 AS new_position
FROM queue_items;

-- two steps through negative numbers so the UNIQUE(position) index never sees a clash
UPDATE queue_items
SET position = -1 - (SELECT new_position FROM queue_reorder WHERE queue_reorder.id = queue_items.id);

UPDATE queue_items SET position = -1 - position;

UPDATE queue_items SET sort_key = position;

-- the playing song's index flips the same way
UPDATE queue_state
SET current_position = CASE
    WHEN (SELECT COUNT(*) FROM queue_items) = 0 THEN -1
    ELSE MAX(0, (SELECT COUNT(*) FROM queue_items) - 1 - current_position)
END
WHERE id = 1;

DROP TABLE queue_reorder;
