/**
 * Intake attachments are data URLs written by the client's browser, so they are untrusted:
 * only these types are ever shown or downloaded, and only through a Blob object URL.
 */
const ALLOWED = /^data:(image\/png|image\/jpeg|image\/webp|application\/pdf);base64,([A-Za-z0-9+/]+={0,2})$/;
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' };

export function parseClientFile(url) {
  const match = typeof url === 'string' ? ALLOWED.exec(url) : null;
  if (!match) return null;
  const [, mime, base64] = match;
  return { mime, base64, extension: EXTENSIONS[mime], isImage: mime.startsWith('image/') };
}

function toObjectUrl(file) {
  const binary = atob(file.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: file.mime }));
}

// Long enough for the new tab or the download to read the blob.
const revokeLater = (objectUrl) => setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);

export function viewClientFile(url) {
  const file = parseClientFile(url);
  if (!file) return false;
  const objectUrl = toObjectUrl(file);
  window.open(objectUrl, '_blank', 'noopener,noreferrer');
  revokeLater(objectUrl);
  return true;
}

export function downloadClientFile(url, baseName) {
  const file = parseClientFile(url);
  if (!file) return false;
  const objectUrl = toObjectUrl(file);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = `${baseName}.${file.extension}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  revokeLater(objectUrl);
  return true;
}
