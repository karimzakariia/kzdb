// The coach reopens the intake form by tagging users.notes; the client's next submit removes it.
const TAG = /\n?\[INTAKE_REOPENED:[^\]]*\]/g;

export function hasReopenTag(notes) {
  return String(notes || "").includes("[INTAKE_REOPENED:");
}

export function removeReopenTag(notes) {
  return String(notes || "").replace(TAG, "").trim();
}

export function addReopenTag(notes, now = new Date()) {
  return `${removeReopenTag(notes)}\n[INTAKE_REOPENED:${now.toISOString()}]`.trim();
}
