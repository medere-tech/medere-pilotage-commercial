import { LONGUEUR_CODE } from './code';
import { estEmailAutorise } from './liste';

/**
 * Connexion par lien ou code envoyé par email (Supabase Auth, décision de Déthié du
 * 16/12/2026). Logique sans dépendance à Next, le client Supabase Auth est injecté.
 *
 * - Une adresse non autorisée (hors DASHBOARD_EMAILS ou hors domaine) ne déclenche aucun
 *   envoi, et la réponse est la même que pour une adresse autorisée (ADR-004) : personne ne
 *   peut savoir qui a accès. Un échec d'envoi n'est donc que journalisé, jamais dit à l'écran.
 * - shouldCreateUser: false : aucun compte n'est jamais créé par la connexion (doc
 *   Supabase « Passwordless email logins »). Les comptes sont créés par Déthié dans
 *   Supabase (docs/mise-en-service.md, §8.2), les inscriptions y sont désactivées.
 * - Les erreurs de Supabase sont journalisées par leur code, jamais avec l'adresse.
 */
/** Supabase répond de la même façon à un code faux et à un code expiré : le message dit les deux. */
export const MESSAGE_CODE_INVALIDE = 'Ce code est faux ou a expiré. Vérifiez-le, ou demandez-en un nouveau.';
export const MESSAGE_INDISPONIBLE = 'Connexion indisponible pour l’instant. À signaler à l’équipe technique.';
export const MESSAGE_LIEN_INVALIDE = 'Ce lien a expiré ou a déjà servi. Demandez-en un nouveau.';

type ErreurAuth = { name?: string; code?: string; status?: number } | null;
export type AuthConnexion = {
  signInWithOtp(p: { email: string; options: { shouldCreateUser: false } }): Promise<{ error: unknown }>;
  verifyOtp(
    p: { email: string; token: string; type: 'email' } | { token_hash: string; type: 'email' },
  ): Promise<{ data: unknown; error: unknown }>;
  signOut(p: { scope: 'local' }): Promise<{ error: unknown }>;
};

const FORMAT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FORMAT_CODE = new RegExp(`^\\d{${LONGUEUR_CODE}}$`);

function decrire(erreur: unknown): string {
  const e = erreur as ErreurAuth;
  return `${e?.name ?? 'erreur'}, code ${e?.code ?? 'inconnu'}, statut ${e?.status ?? 'inconnu'}`;
}

function emailDeLaReponse(data: unknown): string | null {
  const email = (data as { user?: { email?: unknown } | null } | null)?.user?.email;
  return typeof email === 'string' ? email : null;
}

/** Le seul refus porte sur la forme de la saisie : il ne dit rien des accès. */
export async function demanderConnexion(p: { saisie: string; liste: readonly string[]; auth: AuthConnexion }): Promise<{ ok: true } | { ok: false; message: string }> {
  const email = p.saisie.trim().toLowerCase();
  if (!FORMAT_EMAIL.test(email)) return { ok: false, message: 'Saisissez une adresse email complète.' };
  if (!estEmailAutorise(email, p.liste)) return { ok: true };
  const { error } = await p.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) console.error(`connexion : envoi du lien refusé par Supabase Auth (${decrire(error)})`);
  return { ok: true };
}

export async function verifierCode(p: {
  saisieEmail: string;
  saisieCode: string;
  liste: readonly string[];
  auth: AuthConnexion;
}): Promise<{ ok: true } | { ok: false; message: string }> {
  const email = p.saisieEmail.trim().toLowerCase();
  const code = p.saisieCode.replace(/\s/g, '');
  if (!estEmailAutorise(email, p.liste) || !FORMAT_CODE.test(code)) return { ok: false, message: MESSAGE_CODE_INVALIDE };
  const { data, error } = await p.auth.verifyOtp({ email, token: code, type: 'email' });
  if (error) {
    console.error(`connexion : code refusé par Supabase Auth (${decrire(error)})`);
    return { ok: false, message: MESSAGE_CODE_INVALIDE };
  }
  if (!estEmailAutorise(emailDeLaReponse(data), p.liste)) {
    await p.auth.signOut({ scope: 'local' });
    return { ok: false, message: MESSAGE_CODE_INVALIDE };
  }
  return { ok: true };
}

/**
 * Lien du courriel : modèle Supabase « Magic link » réécrit en
 * {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email (doc « Passwordless
 * email logins », rendu côté serveur), vérifié par verifyOtp({ token_hash, type }).
 */
export async function confirmerLien(p: {
  tokenHash: string | null;
  type: string | null;
  liste: readonly string[];
  auth: AuthConnexion;
}): Promise<{ ok: true } | { ok: false; motif: 'lien' | 'refuse' }> {
  if (!p.tokenHash || p.type !== 'email') return { ok: false, motif: 'lien' };
  const { data, error } = await p.auth.verifyOtp({ token_hash: p.tokenHash, type: 'email' });
  if (error) {
    console.error(`connexion : lien refusé par Supabase Auth (${decrire(error)})`);
    return { ok: false, motif: 'lien' };
  }
  if (!estEmailAutorise(emailDeLaReponse(data), p.liste)) {
    await p.auth.signOut({ scope: 'local' });
    return { ok: false, motif: 'refuse' };
  }
  return { ok: true };
}
