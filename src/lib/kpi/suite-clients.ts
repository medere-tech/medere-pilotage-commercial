import type { ClientAffiche } from './clients-affiches.ts';

export type ListeClients = { lignes: ClientAffiche[]; total: number };

/**
 * Ajoute une page à la liste déjà affichée. La liste a pu bouger entre deux lectures : un client déjà
 * affiché ne l'est pas deux fois, et une page sans rien de nouveau marque la fin.
 */
export function ajouterPage(avant: ListeClients, page: ListeClients): ListeClients {
  const connus = new Set(avant.lignes.map((l) => l.lien));
  const nouvelles = page.lignes.filter((l) => !connus.has(l.lien));
  const lignes = [...avant.lignes, ...nouvelles];
  return { lignes, total: nouvelles.length === 0 ? lignes.length : page.total };
}
