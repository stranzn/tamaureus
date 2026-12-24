-- How loud each part of a song is, for the bars of the seek bar. Made from the audio when a
-- song first plays (see waveform.rs), so a song without a row here just doesn't have one yet
CREATE TABLE track_waveforms (
    track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    version  INTEGER NOT NULL,                  -- of the calculation, older ones are redone
    peaks    BLOB    NOT NULL                   -- one byte per part, 255 = the loudest
);
