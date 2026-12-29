export interface Track {
  id: number;
  file_path: string;
  title: string;
  artist_name: string;
  album_name: string | null;
  duration_ms: number;
  cover: string | null; // for coverUrl
}

// mirrors the Rust TrackDetails struct
export interface TrackDetails {
  album_id: number | null;
  track_number: number | null;
  track_total: number | null;
  release_year: number | null;
  upload_year: number | null; // of a download
}

export interface Album {
  id: number;
  title: string;
  artist_name: string;
  artists_tagged: boolean;
  track_count: number;
  cover: string | null; // for coverUrl
}

// one artist found in a credit like "A feat. B". parts: the names it could be split into
// when it's unclear whether it's one artist ("Simon & Garfunkel") or several
export interface ArtistCredit {
  name: string;
  parts: string[];
}

// mirrors the Rust AlbumMatch enum: which album a song that's being added belongs to
export type AlbumMatch =
  | { status: "none" }
  | { status: "new" }
  | { status: "existing"; album: Album }
  | { status: "suggested"; albums: Album[] };

export interface Playlist {
  id: number;
  name: string;
  track_count: number;
  pin_position: number | null; // place in the sidebar, null = not pinned
  cover_path: string | null;
  cover_url: string | null;
  covers: string[]; // of the first 4 songs that have one, for coverUrl
}
