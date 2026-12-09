# medere-pilotage-commercial

Dashboard de pilotage commercial de Médéré. Un seul écran, réservé à la directrice commerciale,
qui remplace les allers-retours entre Airtable, Aircall et Flunter : activité et CA de chaque
commercial au jour et à la semaine, comparés à l'objectif, au mois précédent et à l'année précédente,
avec des alertes simples envoyées dans Slack.

Demandeuse : Laura, directrice commerciale (brief du 02/12/2026). Outil **privé** : aucun commercial
ne le voit, aucun classement n'est affiché à l'équipe.

| Document | Contenu |
|---|---|
| [`CLAUDE.md`](CLAUDE.md) | Règles de travail de Claude Code sur ce dépôt |
| [`docs/cadrage.md`](docs/cadrage.md) | Besoin, périmètre, règles de calcul, risques, questions ouvertes |
| [`docs/donnees.md`](docs/donnees.md) | Sources, IDs Airtable et HubSpot, pièges relevés dans les données |
| [`docs/roadmap.md`](docs/roadmap.md) | Lots, dans l'ordre, avec leur critère de fin |
| [`docs/definition-de-termine.md`](docs/definition-de-termine.md) | Ce qu'un lot doit prouver pour être accepté |
| [`docs/modele-rapport.md`](docs/modele-rapport.md) | Format du rapport de fin de tâche |
| [`docs/mise-en-service.md`](docs/mise-en-service.md) | Variables, migrations, collecte horaire, restauration, vérification des IDs |
| [`docs/adr/`](docs/adr/) | Décisions d'architecture |

Stack : Next.js (App Router, TypeScript) sur Vercel, Postgres sur Supabase (région UE), collecte
horaire depuis Airtable, Aircall et HubSpot.

Dépôt privé. Seul Déthié écrit sur GitHub (commits, push, PR, merge, releases).
