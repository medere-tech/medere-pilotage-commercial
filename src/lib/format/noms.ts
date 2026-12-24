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
