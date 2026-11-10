// B28 (P13 / K4): one canonical payment-channel list. Creating a client
// code means the client paid — Karim collects the money first — so the
// channel is recorded at creation, under package + duration. The four
// channels are the only ones offered anywhere; older stored values keep
// their display label and are never invented when the field is empty.
export const PAYMENT_CHANNELS = [
  { id: "CASH", label: "كاش نقدي" },
  { id: "VCASH", label: "فودافون كاش" },
  { id: "INSTAPAY", label: "إنستاباي (InstaPay)" },
  { id: "VISA", label: "فيزا" },
];

// Values written before the unification, kept for reading only.
export const LEGACY_PAYMENT_CHANNEL_LABELS = {
  VODAFONE_CASH: "فودافون كاش",
  CARD: "فيزا",
  BANK: "تحويل بنكي",
  BANK_TRANSFER: "تحويل بنكي",
  ONLINE: "الدفع الإلكتروني",
  OTHER: "طريقة أخرى",
};

export function normalizePaymentChannel(value) {
  if (value === undefined || value === null) return null;
  const v = String(value).trim().toUpperCase();
  if (!v) return null;
  if (v === "VODAFONE_CASH") return "VCASH";
  if (v === "CARD") return "VISA";
  if (PAYMENT_CHANNELS.some((c) => c.id === v)) return v;
  return null;
}

export function paymentChannelLabel(value) {
  const normalized = normalizePaymentChannel(value);
  if (normalized) return PAYMENT_CHANNELS.find((c) => c.id === normalized).label;
  if (value === undefined || value === null || String(value).trim() === "") return "غير محددة";
  return LEGACY_PAYMENT_CHANNEL_LABELS[String(value).trim().toUpperCase()] || String(value);
}
