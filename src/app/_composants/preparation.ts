import { heureParis, jourParis } from '@/lib/temps/paris';

/** Une vue toutes les deux secondes : jamais tout le menu à la fois sur la base ni sur la session. */
const ENTRE_DEUX_VUES_MS = 2000;
const VERIFICATION_MS = 500;
const MINUTE_MS = 60_000;

/**
 * La collecte de 9 h efface les résultats gardés et le brief part à 9 h 10 : préparer alors toutes les vues
 * lui prendrait la base. Du lundi au vendredi, heure de Paris ; un jour férié en semaine compte comme les autres.
 */
const PAUSE = { debut: '09:00', fin: '09:20' };

export function preparationPermise(instant: Date): boolean {
  const jour = new Date(`${jourParis(instant)}T00:00:00Z`).getUTCDay();
  const heure = heureParis(instant);
  return jour === 0 || jour === 6 || heure < PAUSE.debut || heure >= PAUSE.fin;
}

/**
 * Dit quand une vue du menu peut se préparer : la page affichée d'abord, puis chaque vue à son tour (`rang`).
 * L'heure est revue à chaque minute pile : une page restée ouverte s'arrête à 9 h et reprend à 9 h 20.
 * Rend la fonction qui arrête tout.
 */
export function suivrePreparation(rang: number, remplie: () => boolean, definir: (enPreparation: boolean) => void): () => void {
  let minuterie: ReturnType<typeof setTimeout>;
  let enPreparation = false;
  const changer = (valeur: boolean) => {
    enPreparation = valeur;
    definir(valeur);
  };
  const aLaMinute = () => {
    minuterie = setTimeout(verifier, MINUTE_MS - (Date.now() % MINUTE_MS));
  };
  const monTour = () => {
    if (preparationPermise(new Date())) changer(true);
    aLaMinute();
  };
  const verifier = () => {
    const permise = preparationPermise(new Date());
    if (permise && !enPreparation) {
      minuterie = setTimeout(monTour, rang * ENTRE_DEUX_VUES_MS);
      return;
    }
    if (!permise && enPreparation) changer(false);
    aLaMinute();
  };
  const attendre = () => {
    if (remplie()) verifier();
    else minuterie = setTimeout(attendre, VERIFICATION_MS);
  };
  minuterie = setTimeout(attendre, VERIFICATION_MS);
  return () => clearTimeout(minuterie);
}
