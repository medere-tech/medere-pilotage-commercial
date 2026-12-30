/*
 * File des lectures lourdes de la Vue détaillée (lot 9.3.1b). Lancées toutes ensemble, elles se
 * ralentissent jusqu'à dépasser les 8 secondes que la base accorde à une lecture (mesuré en
 * production le 23/12/2026) : quelques-unes à la fois, dans l'ordre demandé.
 */
export type FileLectures = <T>(lecture: () => Promise<T>) => Promise<T>;

const COUPEE = /statement timeout/;

export function creerFileLectures(simultanees: number, { reprendre = true }: { reprendre?: boolean } = {}): FileLectures {
  const attente: (() => void)[] = [];
  let enCours = 0;
  return async function lire<T>(lecture: () => Promise<T>): Promise<T> {
    if (enCours >= simultanees) await new Promise<void>((passer) => attente.push(passer));
    else enCours++;
    try {
      try {
        return await lecture();
      } catch (erreur) {
        // Coupée par la base (données pas encore en mémoire) : une seule reprise, elle est alors plus rapide.
        if (!reprendre || !(erreur instanceof Error) || !COUPEE.test(erreur.message)) throw erreur;
        return await lecture();
      }
    } finally {
      const suivante = attente.shift();
      if (suivante) suivante();
      else enCours--;
    }
  };
}
