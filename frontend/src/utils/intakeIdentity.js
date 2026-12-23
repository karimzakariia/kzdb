// Pre-launch round 2, item 5: the intake form's identity comes from the
// URL only. Opening /intake/form with no code must open a clean blank
// form — never bound to a previous client (or the coach) whose code,
// phone and saved draft happen to sit in this browser's storage. A
// saved draft is restored only when the code in the link matches it,
// which is exactly the identity this returns.
export function resolveIntakeIdentity(search) {
  const params = new URLSearchParams(String(search || ""));
  const code = String(params.get("code") || "").trim().replace(/^#+/, "").trim();
  if (!code) return { code: "", phone: "" };
  const phone = String(params.get("phone") || "").trim();
  return { code, phone };
}
