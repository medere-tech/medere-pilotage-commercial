# Modèle de rapport de fin de tâche

Recopier ce squelette à la fin de chaque tâche. Aucune section ne se supprime : si elle est vide,
écrire « Rien ».

```markdown
# Rapport — Lot N : <nom> — <date>

## 1. Résultat en une phrase
<Ce qui marche maintenant, ou ce qui bloque.>

## 2. Ce qui a été fait
| Élément | Fichier(s) | Preuve |
|---|---|---|
| … | `src/…:12-48` | test `nom exact` / sortie ci-dessous |

## 3. Tests
- Nouveaux tests (noms exacts) et preuve de leur échec initial.
- Mutations : règle cassée → test tombé → règle rétablie (sorties).
- Suite complète : sortie finale de typecheck, lint, tests, build.

## 4. Recette des chiffres
| Indicateur | Période | Commercial (identifiant technique) | Dashboard | Source | Écart et explication |
|---|---|---|---|---|---|

## 5. Constats sur les données ou les API
<Faits vérifiés, avec la source. Comptes uniquement, aucune donnée personnelle.>

## 6. Écarts par rapport à la spec
<Tout ce qui diffère de la demande, et pourquoi. « Rien » si conforme.>

## 7. Bloquants et questions pour Déthié
<Numérotés. Pour chacun : ce qui bloque, l'option recommandée, l'alternative.>

## 8. Propositions pour la roadmap
<Améliorations non bloquantes, avec le lot où elles iraient. Non codées.>

## 9. Pour Déthié — livraison (PowerShell 5.1, une par ligne)
<Recharger le PATH, git status, git add <fichiers explicites>, git commit -m "…", git push.
Titre et description de PR si nécessaire, et chaque clic à faire.
Variables d'environnement à créer ou modifier dans Vercel ou Supabase, s'il y en a.>
```
