// Reached only when no backend rewrite is configured, e.g. an isolated visual preview.
function unavailable() {
  return Response.json({ error: "No staging API is configured for this preview." },
    { status: 503, headers: { "Cache-Control": "no-store" } });
}
export { unavailable as GET, unavailable as POST, unavailable as PUT, unavailable as PATCH, unavailable as DELETE };
