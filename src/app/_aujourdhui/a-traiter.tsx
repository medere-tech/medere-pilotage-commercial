import Link from 'next/link';

import { Etiquette, Icone } from '@/app/_composants/icones';
import { phraseATraiter, phraseQuiVaBien, type LigneATraiter, type LigneQuiVaBien } from '@/lib/constats/phrases';

import { Calcul } from './calcul';

const TONS = { urgent: ['erreur', 'attention'], a_relancer: ['alerte', 'horloge'] } as const;

/** Ce qui demande une action (C31). Les lignes et leur ordre viennent de la base. */
export function ATraiter({ lignes, avecJournee }: { lignes: LigneATraiter[] | null; avecJournee: boolean }) {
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
            const p = phraseATraiter(l);
            const [ton, icone] = TONS[l.categorie as keyof typeof TONS] ?? (['neutre', 'horloge'] as const);
            // La fiche d'un commercial n'existe pas encore (9.3) : le lien mène à sa ligne de la journée.
            const lien = l.categorie === 'a_relancer' ? <Link href="/devis-clients">{p.action}</Link> : l.categorie === 'urgent' && avecJournee ? <a href="#journee">Voir sa journée</a> : null;
            return (
              <li key={i} className={lien ? 'avec-lien' : undefined}>
                <Etiquette ton={ton} icone={icone}>
                  {p.etiquette}
                </Etiquette>
                <div>
                  <b>{p.titre}</b>
                  <span className="note">{p.details.join(' ')}</span>
                </div>
                {lien}
                {lien && <Icone nom="droite" />}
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

export function QuiVaBien({ lignes }: { lignes: LigneQuiVaBien[] | null }) {
  return (
    <section className="carte va-bien" aria-labelledby="t-va-bien">
      <h2 id="t-va-bien">Ce qui va bien</h2>
      {lignes === null ? (
        <p role="alert">Liste non lue : la base n’a pas répondu.</p>
      ) : lignes.length === 0 ? (
        <p className="vide">Rien à signaler pour l’instant.</p>
      ) : (
        <ul>
          {lignes.map((l, i) => (
            <li key={i}>
              <Icone nom="bien" trait={1.8} />
              <span>{phraseQuiVaBien(l)}</span>
            </li>
          ))}
        </ul>
      )}
      <Calcul>
        <p>Un objectif atteint, ou un CA en hausse sur la semaine précédente aux mêmes jours ouvrés terminés. Le seuil de hausse se change dans la page Réglages.</p>
      </Calcul>
    </section>
  );
}
