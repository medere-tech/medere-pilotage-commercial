/** Nombre de lignes par page, partout où une liste est paginée (C46, C55, C60). */
export const TAILLE_PAGE = 10;

/** Numéro de page lu dans l'adresse. Absent ou illisible : la première. */
export function lireNumeroPage(v: string | string[] | undefined): number {
  return typeof v === 'string' && /^[1-9]\d{0,5}$/.test(v) ? Number(v) : 1;
}

export const nbPages = (total: number) => Math.ceil(total / TAILLE_PAGE);

/** Numéros à montrer : la première page, la dernière, la page courante et ses voisines ; null : des pages sautées. */
export function numerosDePage(page: number, pages: number): (number | null)[] {
  // Aux deux bouts, trois numéros quand même : « 1 2 3 … 52 ».
  const centre = Math.max(2, Math.min(page, pages - 1));
  const gardes = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - centre) <= 1);
  return gardes.flatMap((n, i) => {
    const saut = i === 0 ? 0 : n - gardes[i - 1]! - 1;
    // Une seule page sautée : son numéro prend la même place que les points.
    return saut === 0 ? [n] : saut === 1 ? [n - 1, n] : [null, n];
  });
}
