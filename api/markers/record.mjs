// Explicit file route for POST /api/markers/record on Vercel.
// Vercel's git build only routes single-segment paths to api/[...catchall].mjs,
// so /api/markers/record 404s at the platform level (X-Vercel-Error: NOT_FOUND)
// and never reaches the catchall, which already has POST /markers/record in
// its TABLE (markersRecord, mode B needs no password). There is no vercel.json
// rewrite for markers, so this file catches the multi-segment path and
// delegates in-process to the catchall handler (which strips /api, matches
// the TABLE, and sends CORS headers for https://donttalk.pages.dev).
import handler from '../[...catchall].mjs';
export default handler;
export const config = { maxDuration: 60 };
