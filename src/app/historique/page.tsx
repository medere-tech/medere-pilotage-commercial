import { exigerAcces } from '@/lib/acces/garde';
import { Courbe } from '@/app/_composants/courbe';
import { EtatSources } from '@/app/_composants/etat';
import { titreEcran } from '@/app/_composants/menu';
import { EnTete } from '@/app/_composants/navigation';
import type { EtatSource, SemaineHistorique } from '@/lib/ca/lecteur';
import { creerLecteurSupabase } from '@/lib/ca/lecteur-supabase';
import { accorder } from '@/lib/format/accords';
import { formaterJour } from '@/lib/format/affichage';

export const dynamic = 'force-dynamic';

/** Clé d'une courbe : un bloc (total) ou un commercial. */
function cle(s: SemaineHistorique): string {
  return s.ligne === 'total' ? `total:${s.bloc}` : `commercial:${s.commercialRecordId}`;
}

/**
 * Historique (lot 4) : CA hebdomadaire de chaque commercial et des blocs sur 52
 * semaines (la semaine en cours et les 51 précédentes), superposé à la même semaine
 * ISO de l'année précédente (C14). Une semaine non couverte par les données (D1)
 * n'a pas de point : la ligne s'interrompt, jamais de 0 inventé.
 */
export default async function Historique() {
  // Lot 7 : contrôle d'accès avant toute lecture de données (src/lib/acces/garde.ts).
  await exigerAcces();
  const lecteur = creerLecteurSupabase();
  let semaines: SemaineHistorique[] | null = null;
  let sources: EtatSource[] | null = null;
  try {
    [semaines, sources] = await Promise.all([lecteur.historique(), lecteur.etatCollectes()]);
  } catch (erreur) {
    console.error(`historique : ${(erreur as Error).message}`);
  }

  // Regroupement pour l'affichage seulement : chaque valeur vient telle quelle de historique_hebdo.
  const courbes = new Map<string, SemaineHistorique[]>();
  for (const s of semaines ?? []) courbes.set(cle(s), [...(courbes.get(cle(s)) ?? []), s]);
  const ordre = [...courbes.keys()].sort((a, b) => {
    const rang = (k: string) => (k === 'total:equipe' ? 0 : k.startsWith('commercial') && courbes.get(k)![0]!.bloc === 'equipe' ? 1 : k === 'total:freelances' ? 2 : 3);
    return rang(a) - rang(b) || (courbes.get(a)![0]!.nom ?? '').localeCompare(courbes.get(b)![0]!.nom ?? '', 'fr');
  });
  const reference = courbes.get('total:equipe') ?? [];
  const absentesN1 = reference.filter((s) => !s.n1Disponible);
  const absentes = reference.filter((s) => !s.disponible);
  const couverture = reference[0]?.couverture ?? null;

  return (
    <>
      <EnTete actif="historique" />
      <main id="contenu">
        <h1>{titreEcran('historique')}</h1>
        {semaines === null ? (
          <p role="alert">Historique indisponible : la base n’a pas répondu. Réessayer dans quelques minutes.</p>
        ) : (
          <>
            <p className="sous-titre">
              CA net par semaine (lundi au dimanche, heure de Paris, week-end compris), sur les 52 dernières semaines
              {reference.length > 0 && ` (du ${formaterJour(reference[0]!.lundi)} à la semaine en cours, partielle)`}, face à la même semaine de
              l’année précédente. Décembre et janvier sont gonflés par l’ouverture des budgets DPC : N-1 y est plus parlant que M-1.
            </p>
            {absentesN1.length > 0 && (
              <p className="alerte" role="note">
                N-1 non disponible pour {accorder(absentesN1.length, 'semaine', 'semaines')} sur {reference.length} :{' '}
                {couverture ? `les ventes ne sont complètes que depuis le ${formaterJour(couverture)}` : 'début de couverture des données inconnu'} (ou semaine 53
                absente l’année précédente). Ces semaines n’ont pas de point N-1.
              </p>
            )}
            {absentes.length > 0 && (
              <p className="alerte" role="note">
                {accorder(absentes.length, 'semaine de la période n’est pas couverte', 'semaines de la période ne sont pas couvertes')} : {couverture ? `les ventes ne sont complètes que depuis le ${formaterJour(couverture)}` : 'aucune donnée'}, pas de point.
              </p>
            )}
            {ordre.map((k) => {
              const s = courbes.get(k)!;
              const premier = s[0]!;
              const titre =
                premier.ligne === 'total' ? (premier.bloc === 'equipe' ? 'Total équipe' : 'Total freelances (hors équipe)') : `${premier.nom ?? 'Sans nom'}${premier.bloc === 'freelances' ? ' (freelance)' : ''}`;
              return (
                <Courbe
                  key={k}
                  id={`courbe-${k.replace(/[^a-zA-Z0-9]/g, '-')}`}
                  titre={titre}
                  description="CA hebdomadaire sur 12 mois glissants (trait plein) et même semaine de l’année précédente (tirets)."
                  abscisses={s.map((x) => ({ cle: x.lundi, libelle: `S${x.semaineIso} ${x.anneeIso}${x.enCours ? ' (en cours)' : ''}` }))}
                  series={[
                    { nom: '12 mois glissants', valeurs: s.map((x) => x.ca) },
                    { nom: 'N-1, même semaine', valeurs: s.map((x) => x.caN1) },
                  ]}
                />
              );
            })}
          </>
        )}
        <EtatSources sources={sources} />
      </main>
    </>
  );
}
