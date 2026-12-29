export const primaryButton =
  "shrink-0 h-10 rounded-lg px-5 text-sm font-semibold bg-accent text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-40";
export const smallButton =
  "shrink-0 h-8 rounded-lg px-3 text-xs font-semibold text-ink border border-line transition-colors hover:border-line-strong hover:bg-raised disabled:opacity-40";
export const quietButton =
  "shrink-0 h-8 rounded-lg px-3 text-xs font-medium text-ink-muted transition-colors hover:text-ink hover:bg-raised";
export const iconButton =
  "p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-raised transition-colors disabled:opacity-40";

// what yt-dlp says is technical: explain the common ones. The original stays under "Details"
const ERROR_EXPLANATIONS: [RegExp, string][] = [
  [/private/i, "This video is private"],
  [/confirm your age|age.restricted/i, "This video is age-restricted, so it can't be downloaded"],
  [/not a bot|too many requests|HTTP Error 429/i, "The site is blocking downloads for now. Try again later"],
  [/in your country|geo.?restrict/i, "This isn't available in your country"],
  [/unsupported url|is not a valid url/i, "This link isn't supported"],
  [
    /getaddrinfo|name resolution|failed to resolve|timed out|connection (refused|reset|aborted)|network is unreachable/i,
    "Couldn't reach the site. Check your internet connection",
  ],
  [/HTTP Error 403/i, "The site refused the download"],
  [/unavailable|HTTP Error 404|been removed/i, "This isn't available anymore"],
];
export const explainError = (error: string) =>
  ERROR_EXPLANATIONS.find(([pattern]) => pattern.test(error))?.[1] ??
  "Something went wrong with this download";

// percent null: busy, but no idea how far along. The whole bar pulses then, as a part of it
// would look like real progress
export default function ProgressBar(props: { percent: number | null }) {
  return (
    <div class="w-full h-1 rounded-full overflow-hidden bg-line">
      <div
        class="h-full rounded-full origin-left bg-accent"
        classList={{
          "animate-pulse": props.percent === null,
          "transition-transform duration-300": props.percent !== null,
        }}
        style={{ transform: `scaleX(${(props.percent ?? 100) / 100})` }}
      />
    </div>
  );
}
