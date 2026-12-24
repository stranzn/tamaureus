export interface Track {
  id: number;
  file_path: string;
  title: string;
  artist_name: string;
  album_name: string | null;
  duration_ms: number;
  thumbnail_base64: string | null;
  thumbnail_mime: string | null;
}

// mirrors the Rust TrackDetails struct
export interface TrackDetails {
  album_id: number | null;
  track_number: number | null;
  track_total: number | null;
  year: number | null;
}

export interface Album {
  id: number;
  title: string;
  artist_name: string;
  artists_tagged: boolean;
  track_count: number;
  thumbnail_base64: string | null;
  thumbnail_mime: string | null;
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
  thumb1_base64: string | null;
  thumb1_mime: string | null;
  thumb2_base64: string | null;
  thumb2_mime: string | null;
  thumb3_base64: string | null;
  thumb3_mime: string | null;
  thumb4_base64: string | null;
  thumb4_mime: string | null;
  thumbnails: { base64: string; mime: string }[];
}