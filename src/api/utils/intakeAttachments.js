/** Intake uploads arrive as data URLs inside the answers: images or PDF only, checked by content. */

export const MAX_INTAKE_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const ascii = (buf, from, to) => buf.subarray(from, to).toString("latin1");
const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1", "heif"]);
const isHeif = (b) => ascii(b, 4, 8) === "ftyp" && HEIF_BRANDS.has(ascii(b, 8, 12));

const SIGNATURES = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b[0] === 0x89 && ascii(b, 1, 4) === "PNG",
  "image/webp": (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP",
  "image/heic": isHeif,
  "image/heif": isHeif,
  "application/pdf": (b) => ascii(b, 0, 5) === "%PDF-",
};

const WRONG_TYPE = "نوع الملف غير مقبول. المسموح: صورة (JPG أو PNG أو WEBP أو HEIC) أو ملف PDF.";
const TOO_LARGE = "حجم الملف أكبر من 10 ميجابايت. ارفع ملفاً أصغر.";

function problemWith(dataUrl) {
  const comma = dataUrl.indexOf(",");
  const header = comma > 0 ? /^data:([^;,]*)(?:;[^;,]*)*;base64$/i.exec(dataUrl.slice(0, comma)) : null;
  const matches = header && SIGNATURES[header[1].toLowerCase()];
  if (!matches) return WRONG_TYPE;
  if (Math.floor(((dataUrl.length - comma - 1) * 3) / 4) - 2 > MAX_INTAKE_ATTACHMENT_BYTES) return TOO_LARGE;
  const bytes = Buffer.from(dataUrl.slice(comma + 1), "base64");
  if (bytes.length > MAX_INTAKE_ATTACHMENT_BYTES) return TOO_LARGE;
  return matches(bytes) ? null : WRONG_TYPE;
}

/** The first refused attachment's message anywhere in the answers, or null. */
export function findInvalidAttachment(node) {
  if (typeof node === "string") return /^data:/i.test(node) ? problemWith(node) : null;
  if (!node || typeof node !== "object") return null;
  for (const value of Object.values(node)) {
    const problem = findInvalidAttachment(value);
    if (problem) return problem;
  }
  return null;
}
