export interface Contact {
  id: number;
  platform: string;
  label: string;
  link: string;
  description: string | null;
}

export interface Track {
  id: number;
  slug: string;
  title: string;
  artist: string;
  album: string | null;
  /** who released it first, when this is someone else's song */
  originalArtist: string | null;
  kind: "cover" | "original";
  /** position within its album, so multi-part works stay in order */
  track: number | null;
  /** LRC when timestamped, plain text otherwise, read from the file's tags */
  lyrics: string | null;
  date: string;
  duration: number;
  src: string;
  cover: string | null;
  /** Matching MusicXML attachment in public/music/scores. */
  score?: string | null;
  /** 1200x630 share card, drawn by `bun run music:og` */
  og: string | null;
  /** Left off the shelf. Its own page still plays it, for whoever has the link. */
  unlisted?: boolean;
}

export interface Project {
  id: number;
  name: string;
  description: string;
  link: string | null;
  git_link: string;
  language: string | null;
  date: string;
  status: string;
  tech_stack: string[];
  full_name: string | null;
  relevance: number | null;
}
