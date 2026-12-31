/**
 * The code of a picked swap that carries only a name. History, progression and logs are kept per code,
 * so it has to be the same for the same pick and different for different movements.
 */
const slug = (text) => String(text || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');

// A name with no Latin letters: a short stable fingerprint of it.
function fingerprint(text) {
  let hash = 2166136261;
  for (const char of String(text || '')) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return `CUSTOM_${(hash >>> 0).toString(16).toUpperCase()}`;
}

const codeFrom = (text) => (/[A-Z]/.test(slug(text)) ? slug(text) : fingerprint(text));

export function swapCodeFor(candidate, originalCode) {
  const name = candidate?.name_en || candidate?.name || candidate?.name_ar;
  // "Dumbbell/Cable Variation" is the original movement on other equipment: its code names both.
  const variation = /^(Dumbbell|Cable) Variation\b/i.exec(String(name || ''));
  if (!variation) return codeFrom(name);
  const original = codeFrom(originalCode).replace(/^((DUMBBELL|CABLE)_VARIATION_)+/, '').replace(/^HELD_SLOT_/, '');
  return `${variation[1].toUpperCase()}_VARIATION_${original}`;
}
