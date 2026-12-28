import Link from 'next/link';

import { Etiquette, Icone } from '@/app/_composants/icones';
import { TexteAvecNoms } from '@/app/_composants/nom';
import { phraseATraiter, phraseQuiVaBien, type LigneATraiter, type LigneQuiVaBien, type SemainePersonne } from '@/lib/constats/phrases';
import { anneeCourante } from '@/lib/format/affichage';
import type { Annuaire } from '@/lib/format/noms';

import { Calcul } from './calcul';

const TONS = { urgent: ['erreur', 'attention'], a_relancer: ['alerte', 'horloge'] } as const;

/** Ce qui demande une action (C31). Les lignes et leur ordre viennent de la base. */
type Ligne = LigneATraiter & { commercialRecordId: string | null };

export function ATraiter({ lignes, court, annuaire, semaines }: { lignes: Ligne[] | null; court: (nom: string) => string; annuaire: Annuaire; semaines: ReadonlyMap<string, SemainePersonne> }) {
  return (
    <section className="carte a-traiter" aria-labelledby="t-a-traiter">
      <h2 id="t-a-traiter">À traiter</h2>
      {lignes === null ? (
        <p role="alert">Liste non lue : la base n’a pas répondu.</p>
      ) : lignes.length === 0 ? (
        <p className="vide">Rien à traiter pour l’instant.</p>
      ) : (
        <ul>
          {lignes.map((l, i) => {
            const p = phraseATraiter({ ...l, nom: l.nom === null ? null : court(l.nom) }, anneeCourante(), semaines.get(l.commercialRecordId ?? '') ?? null);
            const [ton, icone] = TONS[l.categorie as keyof typeof TONS] ?? (['neutre', 'horloge'] as const);
            const lien =
              l.categorie === 'a_relancer' ? (
                <Link href="/devis-clients">{p.action}</Link>
              ) : l.categorie === 'urgent' && l.commercialRecordId !== null ? (
                <Link href={{ pathname: '/commerciaux', query: { commercial: l.commercialRecordId } }}>
                  {p.action}
                  {l.nom !== null && <span className="lecture"> avec {court(l.nom)}</span>}
                </Link>
              ) : null;
            return (
              <li key={i} className={lien ? 'avec-lien' : undefined}>
                <Etiquette ton={ton} icone={icone}>
                  {p.etiquette}
                </Etiquette>
                <div>
                  <b>
                    <TexteAvecNoms texte={p.titre} annuaire={annuaire} />
                  </b>
                  <span className="note hors-telephone">{p.details.join(' ').replace(/\.$/, '')}</span>
                  <span className="note hors-ordinateur">{p.court}</span>
                </div>
                {lien}
                {lien && <Icone nom="droite" taille={18} />}
              </li>
            );
          })}
        </ul>
      )}
      <Calcul>
        <p>Urgent : trop de jours ouvrés sans vente, ou, au dernier jour ouvré, premier appel après l’heure limite ou nette baisse des appels. Les jours d’absence ne comptent pas.</p>
        <p>À relancer : devis de l’équipe envoyés et sans signature depuis trop longtemps, sans les devis archivés.</p>
        <p>Chaque seuil se change dans la page Réglages.</p>
      </Calcul>
    </section>
  );
}

export function QuiVaBien({ lignes, court, annuaire }: { lignes: LigneQuiVaBien[] | null; court: (nom: string) => string; annuaire: Annuaire }) {
  return (
    <section className="carte va-bien hors-telephone" aria-labelledby="t-va-bien">
      <h2 id="t-va-bien">Ce qui va bien</h2>
      {lignes === null ? (
        <p role="alert">Liste non lue : la base n’a pas répondu.</p>
      ) : lignes.length === 0 ? (
        <p className="vide">Rien à signaler pour l’instant.</p>
      ) : (
        <ul>
          {lignes.map((l, i) => {
            const p = phraseQuiVaBien({ ...l, nom: l.nom === null ? null : court(l.nom) });
            return (
              <li key={i}>
                <Icone nom="bien" trait={1.8} />
                <span>
                  <b>
                    <TexteAvecNoms texte={p.fort} annuaire={annuaire} />
                  </b>
                  {p.suite}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <Calcul>
        <p>Un objectif atteint, ou un CA en hausse sur la semaine précédente aux mêmes jours ouvrés terminés. Le seuil de hausse se change dans la page Réglages.</p>
      </Calcul>
    </section>
  );
}
