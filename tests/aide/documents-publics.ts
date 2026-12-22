/** Montant : « 45 678,90 € », « 12 k€ », « 500 euros », « € 1500 », y compris coupé avant son unité par un retour à la ligne. */
const MONTANT = /(\d[\d \u00a0\u202f.,]*)\s*[kKM]?\s?(?:€|EUR\b|euros?\b)|€[ \u00a0\u202f]?(\d[\d \u00a0\u202f.,]*)/g;
/** Seul exemple de format admis dans les documents : visiblement inventé. */
const EXEMPLE = '1234,56';

/** Lignes des montants en euros d'un texte, sauf zéro et l'exemple de format. Jamais le montant lui-même. */
export function montantsEnEuros(texte: string): number[] {
  return [...texte.matchAll(MONTANT)].flatMap((m) => {
    const nombre = (m[1] ?? m[2] ?? '').replace(/[ \u00a0\u202f]/g, '').replace(/[.,]$/, '');
    return nombre === EXEMPLE || /^[0.,]+$/.test(nombre) ? [] : [texte.slice(0, m.index).split('\n').length];
  });
}
