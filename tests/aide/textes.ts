/*
 * Lot 8 ter, partie B : ce qu'un texte lu par la directrice commerciale ne contient jamais. Une seule liste,
 * partagée par le contrôle du code source, des pages rendues, des messages et de la base.
 */
export const INTERDITS: [string, RegExp][] = [
  ['tiret long ou demi-cadratin', /[\u2013\u2014]|&[mn]dash;/],
  ['numéro de règle ou de décision', /\b[CQD]\d{1,2}\b|\bADR\b|\b[Ll]ot \d/],
  ['accord non fait', /\((?:s|x|aux|e|es|ent)\)/],
];

/** Contrôles de forme, sur un texte rendu en entier (pas sur un morceau de gabarit). */
export const INTERDITS_RENDUS: [string, RegExp][] = [
  ...INTERDITS,
  ['nom technique (table, fonction, champ, variable d’environnement)', /\b[a-zA-Z]+_[a-zA-Z_]+\b|→/],
  ['identifiant Airtable', /\b(?:app|tbl|fld|sel|rec|viw)[A-Za-z0-9]{14}\b/],
  // Seule forme admise : « 11 h 41 » avec deux espaces insécables, comme une durée (« 1 h 02 min »).
  ['heure qui n’est pas au format « 11 h 41 » (espaces insécables)', /\b\d{1,2}:\d{2}\b|\b\d{1,2}[hH](?:\s?\d{2})?\b|\b\d{1,2} h\s?\d{2}\b|\b\d{1,2}\s?h \d{2}\b/],
  ['jour de la semaine abrégé', /\b(?:lun|mar|mer|jeu|ven|sam|dim)\.\s?\d/i],
  ['date sans le jour de la semaine', /(?<!(?:[Ll]undi|[Mm]ardi|[Mm]ercredi|[Jj]eudi|[Vv]endredi|[Ss]amedi|[Dd]imanche)\s)\b\d{2}\/\d{2}\b(?!\/\d{2}\/)|\b\d{4}-\d{2}-\d{2}\b/],
  ['montant au point décimal', /\d\.\d{2}\s?€/],
  ['total mal nommé', /Total (?:Total|[A-ZÉ])/],
  ['double ponctuation', /[:;,]\s*[:;,.]|\.\s*[;,:]|(?<!\.)\.\s*\.(?!\.)/],
];

export function defauts(texte: string, liste: [string, RegExp][] = INTERDITS_RENDUS): string[] {
  return liste.flatMap(([nom, motif]) => {
    const trouve = motif.exec(texte);
    return trouve ? [`${nom} : « ${texte.slice(Math.max(0, trouve.index - 40), trouve.index + 40).replace(/\s+/g, ' ')} »`] : [];
  });
}

const ENTITES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&nbsp;': '\u00a0' };

/** Texte lu à l'écran ou par un lecteur d'écran : contenu des balises, une ligne par bloc, et attributs lus. */
export function texteVisible(html: string): string {
  const attributs = [...html.matchAll(/\s(?:aria-label|title|placeholder|alt)="([^"]*)"/g)].map((m) => m[1]);
  const contenu = html
    .replace(/<!--.*?-->|<script\b.*?<\/script>/gs, '')
    .replace(/<\/?(?:p|li|ul|ol|h\d|td|th|tr|caption|table|div|nav|main|header|section|form|label|button|option|summary|details|text|title|pre|br|dt|dd|figure|figcaption|legend|fieldset|input|select|svg|g)\b[^>]*>/g, '\n')
    .replace(/<[^>]+>/g, '');
  return [contenu, ...attributs].join('\n').replace(/&(?:amp|lt|gt|quot|nbsp|#x27);/g, (e) => ENTITES[e]!);
}
