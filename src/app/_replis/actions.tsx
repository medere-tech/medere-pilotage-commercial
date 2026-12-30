'use server';

import type { ReactNode } from 'react';

import { DetailOutils } from '@/app/_aujourdhui/fraicheur';
import { TableauMoyennes } from '@/app/_composants/comparaisons';
import { ControlesBrief, Details, JOURS_JOURNAL, NB_EXECUTIONS } from '@/app/alertes/details';
import { ListeArchives, ListeClients, ListeDevis } from '@/app/devis-clients/listes';
import { exigerAcces } from '@/lib/acces/garde';
import { regrouperJournal } from '@/lib/alertes/journal';
import { creerLecteurPilotageSupabase } from '@/lib/alertes/lecteur-pilotage-supabase';
import { jourDemande } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { lireConfigControleBrief } from '@/lib/env/serveur';
import { creerLire } from '@/lib/lecture';
import { jourParis } from '@/lib/temps/paris';

/*
 * Contenu des blocs repliés, lu à leur ouverture seulement (lot 9.7b). Chaque action est un point d'entrée
 * public : le contrôle d'accès y est refait avant toute lecture. Affichage seul, aucune écriture.
 */
const lire = creerLire('bloc replié');
const nonLu = (quoi: string) => <p role="alert">{quoi} : la base n’a pas répondu.</p>;

export async function lireMisesAJour(): Promise<ReactNode> {
  await exigerAcces();
  return <DetailOutils sources={await lire('mises à jour', () => creerLecteurSupabase().etatCollectes())} />;
}

export async function lireAppelsHorsJoursOuvres(jour: string): Promise<ReactNode> {
  await exigerAcces();
  const valide = jourDemande(jour);
  const moyennes = valide === null ? null : await lire('appels du week-end', () => creerLecteurSupabase().moyennesActivite(valide));
  if (moyennes === null) return nonLu('Appels non lus');
  return (
    <>
      <TableauMoyennes id="detail-moyennes" titre="Équipe" lignes={moyennes.lignes} bloc="equipe" />
      <TableauMoyennes id="detail-moyennes-freelances" titre="Freelances" lignes={moyennes.lignes} bloc="freelances" />
    </>
  );
}

export async function lireDevisEnAttente(): Promise<ReactNode> {
  await exigerAcces();
  const devis = await lire('liste des devis en attente', () => creerLecteurPilotageSupabase().listeDevisEnAttente());
  return devis === null ? nonLu('Devis non lus') : <ListeDevis devis={devis} />;
}

export async function lireDevisArchives(): Promise<ReactNode> {
  await exigerAcces();
  const devis = await lire('liste des devis archivés', () => creerLecteurPilotageSupabase().listeDevisArchives());
  return devis === null ? nonLu('Devis archivés non lus') : <ListeArchives devis={devis} />;
}

export async function lireClientsAReinscrire(annee: number): Promise<ReactNode> {
  await exigerAcces();
  const clients = await lire('liste des clients à réinscrire', () => creerLecteurPilotageSupabase().listeClientsAReinscrire());
  return clients === null ? nonLu('Clients non lus') : <ListeClients clients={clients} annee={Number(annee)} />;
}

export async function lireEvaluations(): Promise<ReactNode> {
  await exigerAcces();
  const lecteur = creerLecteurPilotageSupabase();
  const [lignes, executions, controles] = await Promise.all([
    lire('journal', () => lecteur.journal(JOURS_JOURNAL)),
    lire('passages', () => lecteur.executions(NB_EXECUTIONS)),
    lire('contrôles du brief', () => lecteur.controlesBrief()),
  ]);
  if (lignes === null) return nonLu('Évaluations non lues');
  return (
    <Details
      journal={regrouperJournal(lignes, jourParis(new Date()))}
      executions={executions}
      controles={<ControlesBrief controles={controles} configure={!('absentes' in lireConfigControleBrief(process.env))} />}
    />
  );
}
