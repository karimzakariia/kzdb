/**
 * B26-A (P2/P4): one canonical client-code normalization for every
 * server-side client_code comparison. Client codes are displayed with a
 * leading '#' ("#1002") but stored without it ("1002"); a literal
 * comparison of the two rejects the owning client. Only leading '#'
 * characters are stripped — nothing else — so the ownership gates stay
 * closed to anyone else's code.
 */
export function normalizeClientCode(value) {
  if (value === undefined || value === null) return "";
  // Trim FIRST: leading whitespace would otherwise shield the '#' from
  // the strip (e.g. "  #1002 " must become "1002", not "#1002").
  return String(value).trim().replace(/^#+/, "").trim();
}
