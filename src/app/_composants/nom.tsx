import Link from 'next/link';
import { Fragment } from 'react';

import { decouperNoms, type Annuaire } from '@/lib/format/noms';

import type { Champs } from './carte-erreur';

const fiche = (commercial: string, champs: Champs = {}) => ({ pathname: '/commerciaux' as const, query: { commercial, ...champs } });

/** Le nom d'une personne mène à sa fiche. Sans identifiant (total, vente non attribuée) : le nom seul. */
export function NomPersonne({ id, nom, champs }: { id: string | null; nom: string | null; champs?: Champs }) {
  const texte = nom ?? 'Sans nom';
  if (id === null) return texte;
  return (
    <Link href={fiche(id, champs)} className="lien-personne">
      {texte}
    </Link>
  );
}

/** Une phrase dont chaque nom connu mène à la fiche de la personne. */
export function TexteAvecNoms({ texte, annuaire }: { texte: string; annuaire: Annuaire }) {
  return decouperNoms(texte, annuaire).map((m, i) =>
    m.id === null ? (
      <Fragment key={i}>{m.texte}</Fragment>
    ) : (
      <Link key={i} href={fiche(m.id)} className="lien-nom">
        {m.texte}
      </Link>
    ),
  );
}
