/** Arabic-Indic and Persian digits as ASCII. */
export function asciiDigits(value) {
  return String(value ?? "").replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) & 0xf));
}

/**
 * A client's mobile in its stored form: 01XXXXXXXXX for Egypt, +<8 to 15 digits> elsewhere.
 * Null when it is neither.
 */
export function normalizePhone(raw) {
  let phone = asciiDigits(raw).replace(/[\s\-().\u200e\u200f\u202a-\u202e]/g, "");
  if (phone.startsWith("00")) phone = `+${phone.slice(2)}`;
  if (/^\+20/.test(phone)) phone = `0${phone.slice(3).replace(/^0/, "")}`;
  else if (/^201\d{9}$/.test(phone)) phone = `0${phone.slice(2)}`;
  if (/^01[0125]\d{8}$/.test(phone)) return phone;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
}

/** A WhatsApp number as wa.me takes it (country code, digits only), or null when unusable. */
export function normalizeWhatsappNumber(raw) {
  let digits = asciiDigits(raw).replace(/[\s\-().+\u200e\u200f\u202a-\u202e]/g, "");
  if (!/^\d+$/.test(digits)) return null;
  digits = digits.replace(/^00/, "");
  if (/^01[0125]\d{8}$/.test(digits)) digits = `2${digits}`;
  return /^\d{10,15}$/.test(digits) ? digits : null;
}
