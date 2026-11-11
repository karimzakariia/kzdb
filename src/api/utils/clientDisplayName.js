// B26-C5: generic placeholders that were once persisted as a client's
// stored name when an intake or a plan was created without one. A stored
// placeholder is NOT a name: it must never be written as one, and it must
// never be read back as one. Display layers show the account name, or a
// code-derived label when the account has no name at all.
export const GENERIC_CLIENT_PLACEHOLDER_NAMES = new Set([
  "متدرب جديد",
  "متدرب جديد (قيد التعبئة)",
]);

export function isGenericClientName(name) {
  if (name == null) return false;
  return GENERIC_CLIENT_PLACEHOLDER_NAMES.has(String(name).replace(/\s+/g, " ").trim());
}

// The stored name, or null when there is none: missing, blank, or a
// generic placeholder. Callers add their own code-derived label.
export function resolveStoredClientName(user) {
  const raw = user?.full_name ?? user?.name ?? null;
  if (raw == null) return null;
  const cleaned = String(raw).replace(/\s+/g, " ").trim();
  if (!cleaned || isGenericClientName(cleaned)) return null;
  return raw;
}
