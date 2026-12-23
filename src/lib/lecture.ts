/**
 * Lecture d'un écran : chaque donnée a son propre sort. Une fonction en panne rend null, est
 * journalisée avec son contexte, et n'efface pas les autres.
 */
export function creerLire(ecran: string) {
  return async function lire<T>(quoi: string, lecture: () => Promise<T>): Promise<T | null> {
    try {
      return await lecture();
    } catch (erreur) {
      console.error(`${ecran}, ${quoi} : ${(erreur as Error).message}`);
      return null;
    }
  };
}
