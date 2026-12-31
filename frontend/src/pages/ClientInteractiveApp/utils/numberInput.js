/** A typed number as the client's keyboard writes it: Arabic or Persian digits, comma or ٫ for the point. */
export function cleanDecimal(value) {
  return String(value ?? '')
    .replace(/[٠١٢٣٤٥٦٧٨٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[۰۱۲۳۴۵۶۷۸۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[,٫،]/g, '.')
    .replace(/[^\d.]/g, '')
    .replace(/(\..*?)\./g, '$1');
}

/** Whole numbers (reps): anything after the point is dropped, never glued to the digits. */
export const cleanInteger = (value) => cleanDecimal(value).split('.')[0];
