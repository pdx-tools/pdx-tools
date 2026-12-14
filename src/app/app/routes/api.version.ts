// The build that the server serves. A tab compares it with its own to learn
// that a deploy removed its assets. See `lib/staleVersion.ts`.
export function loader() {
  return new Response(import.meta.env.VITE_BUILD_ID ?? "");
}
