-- Playlists pinned to the sidebar.
--
-- NULL = not pinned. Otherwise its place among the pinned ones, lowest first. Only the
-- order counts: unpinning leaves gaps
ALTER TABLE playlists ADD COLUMN pin_position INTEGER;
