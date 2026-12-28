import Link from 'next/link';

import { formaterHeure } from '@/lib/format/affichage';
import { heureParis } from '@/lib/temps/paris';

import { Icone } from './icones';

export type Ecran = '/' | '/semaine' | '/mois' | '/historique' | '/kpi' | '/commerciaux' | '/alertes' | '/devis-clients' | '/reglages';
/** Ce que l'adresse portait déjà (période de la Vue détaillée) : à garder en rechargeant. */
export type Champs = Record<string, string>;

/** Recharge la page entière, sans JavaScript. */
export function Reessayer({ action = '/', jour, champs = {} }: { action?: Ecran; jour: string | null; champs?: Champs }) {
  return (
    <form method="get" action={action}>
      {jour !== null && <input type="hidden" name="jour" value={jour} />}
      {Object.entries(champs).map(([nom, valeur]) => (
        <input key={nom} type="hidden" name={nom} value={valeur} />
      ))}
      <button type="submit" className="bouton">
        <Icone nom="chargement" taille={18} />
        <span>
          Réessayer<span className="hors-telephone"> maintenant</span>
        </span>
      </button>
    </form>
  );
}

/** La base ne répond pas : ce que ça veut dire, et quoi faire. */
export function CarteErreur({ action, jour, champs }: { action?: Ecran; jour: string | null; champs?: Champs }) {
  return (
    <section className="carte carte-erreur" role="alert">
      <span className="rond">
        <Icone nom="chargement" taille={26} trait={1.8} />
      </span>
      <h2>Les données ne s’affichent pas.</h2>
      <p>La connexion aux ventes, aux devis et aux appels a échoué à {formaterHeure(heureParis(new Date()))}. Vos données sont intactes : les chiffres reviendront dès que la connexion sera rétablie.</p>
      <div className="actions">
        <Reessayer action={action} jour={jour} champs={champs} />
        {action !== '/alertes' && (
          <Link href="/alertes" className="bouton bouton-second">
            Voir le brief de ce matin
          </Link>
        )}
      </div>
    </section>
  );
}
