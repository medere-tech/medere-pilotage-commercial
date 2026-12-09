# ADR-004 — Accès restreint dès le premier déploiement

- Statut : **reportée (08/12/2026, décision de Déthié)**. Les données s'affichent sans restriction
  d'accès pendant la construction, pour avancer. La connexion Google, `DASHBOARD_EMAILS` et le test de
  refus sont repris par le lot « Accès restreint » de `docs/roadmap.md`. Seule la partie « les routes de
  collecte n'acceptent que `CRON_SECRET` » s'applique dès le lot 1.

## Contexte

Le dashboard affiche le CA et les performances nominatives de chaque commercial. Le brief exige
qu'il reste privé : aucun classement visible par l'équipe. Sur l'agent mail DPC, la sécurité avait été
ajoutée après les données ; ici, une adresse Vercel transmise par erreur exposerait immédiatement des
données sensibles.

## Décision

- **Aucune donnée réelle n'est affichée en production avant que l'accès soit restreint** (lot 1).
- Connexion Google, domaine `medere.fr` uniquement, puis contrôle d'une **liste blanche**
  `DASHBOARD_EMAILS` (variable d'environnement : c'est un contrôle d'accès, règle maison).
  Au départ : Laura, Déthié, et Harry si Laura le souhaite.
- Le contrôle se fait **côté serveur**, sur chaque page et chaque route ; l'interface ne décide de rien.
- Les routes de collecte n'acceptent que `CRON_SECRET` (ADR-003).
- Les en-têtes de sécurité usuels et `noindex` sont posés dès le lot 1.
- Le fournisseur de connexion Google (Supabase Auth ou bibliothèque Next.js) est choisi au lot 1,
  en reprenant ce qui fonctionne sur `medere-quiz-commerciaux` si c'est compatible.

## Conséquences

- Un test prouve qu'une adresse `medere.fr` hors liste est refusée, page et route comprises.
- Ajouter ou retirer quelqu'un demande de modifier la variable dans Vercel : c'est voulu, personne ne
  peut s'accorder l'accès depuis l'interface.
