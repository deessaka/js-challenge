---
status: accepted
---

# Progression serveur, indices paresseux et résilience réseau dans la CLI

## Contexte

La CLI terminale est le frontend d’apprentissage principal de Codojo. Elle conserve ses cinq vues terminal définies par l’[ADR-0004](./0004-integrated-terminal-editor-engine.md), son éditeur intégré et son espace de travail virtualisé défini par l’[ADR-0005](./0005-virtual-workspace-and-debug.md). Le contrat API v1 expose déjà les données nécessaires à l’apprentissage, mais la CLI n’en exploite qu’une partie :

- la progression est recalculée localement à partir du catalogue (exercices terminés et somme des points) alors que `GET /api/v1/progress` fournit déjà le résumé de progression, y compris `currentStreak` ;
- le champ `hint` appartient au détail `GET /api/v1/challenges/:slug`, mais la TUI travaille sur les résumés du catalogue où il est absent ; aucun parcours ne permet de demander un indice ;
- les appels réseau n’ont ni timeout ni politique de nouvelle tentative. Sur Render Free, le réveil d’une instance peut laisser une commande bloquée ou produire une erreur brute ; les réponses `429` de limitation de débit ne sont pas traitées selon `Retry-After`.

Ces constats ne nécessitent ni nouvel endpoint, ni changement de schéma, ni modification du moteur d’évaluation. Le serveur reste la source de vérité de la progression, des indices et de la validation.

## Décisions

### 1. La progression affichée vient du serveur

La CLI consomme `GET /api/v1/progress` et utilise le résumé serveur comme source de vérité pour les points, les exercices terminés, débloqués et en cours, ainsi que pour la série (`currentStreak`). La série n’est jamais recalculée côté client : sa règle métier, notamment les jours UTC du contrat API v1, appartient au serveur.

La commande `codojo progress` affiche ce résumé dans un format lisible par un apprenant. Dans la TUI, le header reçoit un résumé optionnel et affiche les points et la série serveur dès qu’il est chargé. Avant ce chargement ou si le résumé est indisponible, le header conserve un fallback lisible dérivé du catalogue afin de ne pas laisser un écran vide ou incohérent.

Après une soumission officielle acceptée, la progression et le catalogue sont rechargés. Un échec de ce rafraîchissement ne doit ni masquer le résultat de la soumission ni bloquer la navigation : la dernière valeur connue reste affichée jusqu’à la tentative suivante.

### 2. Les indices sont chargés paresseusement dans une vue existante

L’indice reste une donnée du détail d’un exercice (`GET /api/v1/challenges/:slug`) et n’est pas ajouté aux résumés du catalogue. La CLI expose deux accès :

- `codojo hint <slug>` récupère le détail et affiche le titre et l’indice, ou un message explicite lorsque l’exercice n’a pas d’indice ;
- dans la vue terminal Consignes, le raccourci `h` (`instructions-hint`) charge le détail à la demande et bascule l’affichage de l’indice.

L’indice est masqué par défaut pour ne pas divulguer la solution pendant la lecture de l’énoncé. La première activation charge le détail de l’exercice via le client API existant ; le résultat est mis en cache en mémoire pour la session afin d’éviter un appel répété lors des bascules suivantes. Le cache est réinitialisé lorsque l’exercice sélectionné change. La vue gère quatre états : masqué, chargement, disponible (avec indice ou message d’absence) et erreur. Une erreur de chargement ne doit pas changer la vue, la sélection ni le code en cours.

Le raccourci est déclaré dans le catalogue unique des raccourcis de la CLI, actif uniquement dans la vue Consignes, et documenté dans l’Aide et le README. Aucune sixième vue terminal n’est créée et les mouvements Vim de l’éditeur ne sont pas affectés.

### 3. Le client API applique une politique de résilience bornée

`ApiClient` applique désormais un timeout par tentative, un nombre maximal de tentatives et un backoff exponentiel court. Les valeurs par défaut sont :

- timeout de 15 secondes par tentative ;
- maximum de 3 tentatives ;
- backoff de 500 ms puis 1 s entre tentatives après une erreur réseau, un timeout ou une réponse `502`, `503` ou `504` ;
- plafond d’attente automatique de 5 secondes pour un `429`.

Seules les opérations sûres sont retentées : les requêtes `GET`, les dry-runs read-only et les soumissions officielles portant une clé d’idempotence. Les autres réponses `4xx` et les réponses métier (par exemple `403 CHALLENGE_LOCKED`) ne sont jamais retentées. Un échec après la dernière tentative conserve le message serveur lorsqu’il existe et produit un message français actionnable sinon ; un timeout final mentionne la possibilité que le serveur soit en cours de démarrage.

Pour un `429`, le client lit `Retry-After` (en secondes ou sous forme de date HTTP) ainsi que le champ `retryAfter` du payload en secondes. Si le délai est inférieur ou égal à 5 secondes et qu’il reste des tentatives, le client attend puis réessaie. Si le délai dépasse le plafond, il échoue immédiatement avec un `ApiError` indiquant le délai avant nouvel essai, sans bloquer silencieusement la TUI. Les messages d’erreur ne contiennent jamais de token ni d’en-tête d’authentification.

Les options de résilience du client (timeout, nombre de tentatives, délais, fonction d’attente et éventuel `fetch` injecté) sont optionnelles et injectables afin que les tests soient déterministes et ne dépendent pas du réseau ni d’attentes réelles.

## Alternatives considérées

- **Calculer la série localement à partir de l’historique des soumissions** : rejeté, car le catalogue ne porte pas l’historique complet et la règle des jours UTC appartient au serveur. Deux calculs finiraient par diverger.
- **Inclure `hint` dans tous les résumés du catalogue** : rejeté, car cela alourdit les réponses et exposerait l’indice à des clients qui n’en ont pas besoin. Le chargement paresseux du détail suffit et respecte le contrat API existant.
- **Créer une sixième vue terminal dédiée aux indices** : rejeté, car l’ADR-0004 fixe cinq vues exclusives et la consultation d’un indice appartient à la vue Consignes.
- **Attendre indéfiniment ou échouer immédiatement sans retry** : rejeté dans les deux cas. L’attente indéfinie bloque la TUI pendant le cold start Render ; l’échec immédiat transforme une indisponibilité passagère en erreur brutale.
- **Retenter toutes les requêtes, y compris les mutations sans clé d’idempotence** : rejeté, car cela peut produire une double soumission ou une double validation.
- **Attendre automatiquement un `Retry-After` long (par exemple 60 secondes)** : rejeté, car une attente silencieuse d’une minute donnerait l’impression d’un terminal figé. Un plafond de 5 secondes suivi d’une erreur explicite est préférable.

## Conséquences

- La CLI affiche la progression réelle sans changement d’API ni de base de données ; les tests peuvent vérifier les valeurs serveur et le fallback d’affichage.
- La vue Consignes reste l’unique surface d’indice dans la TUI ; le cache est volontairement limité à la session et ne constitue pas un cache hors ligne.
- Les tests du client API doivent simuler `fetch`, le temps et les réponses `429`/`5xx` sans attentes réelles ; les tests de commandes peuvent utiliser un serveur HTTP local éphémère.
- Le contrat de compatibilité de `ApiClient` est conservé : les appels existants restent valides sans fournir d’options de résilience.
- Les évolutions futures (cache persistant, file d’attente hors ligne, coach IA, i18n, gamification étendue) restent hors de cette décision et devront faire l’objet de leurs propres décisions si elles modifient ce cadre.
