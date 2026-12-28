/**
 * Noms dans une phrase : le prénom suffit, comme dans la maquette ; le nom entier revient dès que deux
 * personnes de la liste partagent le même prénom, ou pour un nom qu'elle ne contient pas.
 */
export function nomsCourts(noms: readonly (string | null)[]): (nom: string) => string {
  const prenom = (nom: string) => nom.split(' ')[0]!;
  const connus = new Set(noms.filter((n): n is string => n !== null));
  const nb = new Map<string, number>();
  for (const n of connus) nb.set(prenom(n), (nb.get(prenom(n)) ?? 0) + 1);
  return (nom) => (connus.has(nom) && nb.get(prenom(nom)) === 1 ? prenom(nom) : nom);
}

/** « A », « A et B », « A, B et C ». */
export const enumerer = (mots: readonly string[]): string => (mots.length < 2 ? (mots[0] ?? '') : `${mots.slice(0, -1).join(', ')} et ${mots.at(-1)}`);

/** Qui est derrière un nom écrit dans une phrase : nom entier, ou prénom s'il est unique. */
export type Annuaire = ReadonlyMap<string, string>;

/** Un nom porté par deux personnes n'y figure pas : jamais la fiche d'une autre. */
export function creerAnnuaire(personnes: readonly { id: string | null; nom: string | null }[], court = nomsCourts(personnes.map((p) => p.nom))): Annuaire {
  const ids = new Map<string, Set<string>>();
  for (const { id, nom } of personnes) {
    if (id === null || nom === null) continue;
    for (const n of [nom, court(nom)]) ids.set(n, (ids.get(n) ?? new Set<string>()).add(id));
  }
  return new Map([...ids].filter(([, s]) => s.size === 1).map(([n, s]) => [n, [...s][0]!]));
}

/** Découpe une phrase autour des noms connus, sans rien y changer. Un nom n'est jamais pris au milieu d'un mot. */
export function decouperNoms(texte: string, annuaire: Annuaire): { texte: string; id: string | null }[] {
  const noms = [...annuaire.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (noms.length === 0) return [{ texte, id: null }];
  const morceaux = texte.split(new RegExp(`(?<![\\p{L}\\p{N}])(${noms.join('|')})(?![\\p{L}\\p{N}])`, 'u'));
  return morceaux.map((m, i) => ({ texte: m, id: i % 2 === 1 ? annuaire.get(m)! : null })).filter((m) => m.texte !== '');
}
