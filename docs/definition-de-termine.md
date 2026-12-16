# Définition de « terminé »

Un lot n'est accepté que si **chaque** point est rempli et **prouvé** dans le rapport.

## Preuves

- [ ] Chaque affirmation cite sa preuve : `fichier:ligne`, nom exact d'un test, ou sortie de commande.
- [ ] Les commandes de vérification ont été lancées **en séquence** (machine de 8 Go), et leur sortie
      finale figure dans le rapport : typecheck, lint, tests (suite complète), build.

## Chiffres

- [ ] Chaque indicateur livré est **recetté contre sa source** sur des jours et des semaines réels :
      les deux chiffres figurent dans le rapport, et tout écart est expliqué ou corrigé.
- [ ] Le CA est juste **au centime**. Un écart, même d'un euro, est bloquant.
- [ ] Les comparaisons (M-1, N-1) portent sur le même nombre de jours ouvrés écoulés.

## Tests

- [ ] Chaque comportement nouveau a un test, écrit **avant** le code, avec la sortie qui montre son échec initial.
- [ ] Chaque règle gardée par un test a été **cassée volontairement** une fois : le test tombe,
      puis la règle est rétablie. La sortie des deux exécutions figure dans le rapport.
- [ ] Les fixtures sont inventées et n'imposent rien que le vrai chemin oublierait
      (une fixture qui pose un champ que la vraie source ne pose pas est un faux vert).
- [ ] Les tests de dates couvrent : changement d'heure (fin mars, fin octobre), appel après minuit
      heure de Paris, jour férié, week-end, premier et dernier jour du mois.
- [ ] La suite complète fait foi : « sans lien avec ce lot » est une hypothèse, pas un fait.

## Conception

- [ ] Une seule implémentation de chaque indicateur (côté base), l'écran ne fait qu'afficher.
- [ ] Fail-closed : une collecte en échec n'écrase rien, l'écran signale la source en retard,
      aucune alerte n'est envoyée sur des données en retard.
- [ ] Idempotence : relancer une collecte ne crée aucun doublon (preuve : deux exécutions, même compte).
- [ ] Aucun réglage métier en dur ni en variable d'environnement (voir `CLAUDE.md`, « Où se règle quoi »).
- [ ] Aucune donnée personnelle réelle ni aucun secret dans le dépôt, les tests ou le rapport.
- [ ] Toute route de collecte exige `CRON_SECRET` côté serveur (test qui prouve le refus). Depuis le
      lot 7 (ADR-004 amendée le 16/12/2026), chaque page et chaque action appelle `exigerAcces()`
      avant toute lecture de données (test qui prouve le refus sans session et hors liste).
- [ ] Les erreurs portent leur contexte (quoi, où, quel identifiant technique).

## Périmètre

- [ ] Rien hors du lot. Les idées hors périmètre sont dans « Propositions pour la roadmap ».
- [ ] Aucune écriture GitHub ni dans les sources (Airtable, HubSpot, Aircall, Notion). Les commandes
      de commit sont fournies à Déthié, complètes, une par ligne.
