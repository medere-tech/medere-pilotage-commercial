import type { ClientPage } from './lecteur-kpi.ts';

const ilYA = (jours: number) => (jours <= 0 ? 'Aujourd’hui' : jours === 1 ? 'Hier' : `Il y a ${jours} jours`);

/** Dernier appel d'un client (C23). `suivi` faux : les appels de son commercial ne sont pas suivis, donc aucun appel connu ne veut rien dire. */
export function dernierAppel(c: Pick<ClientPage, 'joursDepuisAppel' | 'etatAppel'>, suivi: boolean): string {
  if (c.joursDepuisAppel !== null) return ilYA(c.joursDepuisAppel);
  if (!suivi) return 'Non suivi';
  return c.etatAppel === 'sans_numero' ? 'Sans numéro lisible' : 'Jamais appelé';
}
