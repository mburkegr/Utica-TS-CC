/** Type-curve dropdown order: numbered curves by their leading number (1, 2, ... 10, 11), then named curves alphabetically. */
const leadingNumber = (name: string): number | null => { const m = /^(\d+)_/.exec(name); return m ? Number(m[1]) : null; };

export function compareCurveNames(a: string, b: string): number {
  const na = leadingNumber(a), nb = leadingNumber(b);
  if (na !== null && nb !== null && na !== nb) return na - nb;
  if (na !== null && nb === null) return -1;
  if (na === null && nb !== null) return 1;
  return a.localeCompare(b, undefined, { sensitivity: "base" });
}
