---
status: accepted
---

# Exécuter le T-SQL dans des workers SQL Server isolés

Le T-SQL soumis par un apprenant est du code non fiable et ne doit jamais s’exécuter dans le processus Adonis ni contre la base applicative. Codojo utilisera un petit pool borné de workers SQL Server préchauffés : un seul travail non fiable à la fois par worker, dans une base de travail jetable restaurée depuis un jeu de référence immuable. Chaque cas de test repart d’un état propre; les changements et données de l’apprenant sont détruits après l’évaluation.

Chaque worker est isolé au niveau du système d’exploitation, sans réseau sortant, secrets de l’application ou accès à PostgreSQL. Le mode requête utilise un compte en lecture seule; le mode script peut modifier les objets et données de sa seule base jetable, sans privilèges serveur. `xp_cmdshell`, SQL CLR, les linked servers, l’accès aux fichiers externes et les changements de configuration serveur sont désactivés ou refusés. Les exercices de laboratoire qui nécessitent des capacités supplémentaires utilisent un profil et une instance jetables dédiés, jamais un serveur partagé avec des soumissions d’autres utilisateurs. Une panne de worker, de contrat ou de restauration est une erreur système; elle ne devient ni un échec de solution ni une progression.

Le runner contrôle les ressources et peut arrêter le worker entier au délai maximal. Les limites de CPU, mémoire, processus, espace de travail, durée, nombre de tests et sortie s’appliquent même si le code SQL exploite une requête coûteuse. Les permissions SQL et fonctions serveur dangereuses sont restreintes en défense complémentaire; elles ne remplacent pas l’isolation OS. Si le nettoyage ou le contrôle de santé échoue, le worker est retiré du pool et recréé avant toute autre soumission.

Pour les modes requête et script courts, l’API attend le résultat en passant par le contrôle de capacité existant; la saturation est refusée proprement plutôt que d’accumuler des travaux illimités. Le mode laboratoire multi-sessions est hors de ce chemin synchrone et nécessite un contrat d’exécution distinct. `GO` est interprété comme séparateur de lots côté runner, jamais envoyé au moteur comme une instruction; le runner choisit la base de travail et `USE` ne peut pas en sortir. Les soumissions ordinaires ne créent pas de base ni ne modifient la configuration du serveur.

## Options considérées

- **Démarrer une instance complète par soumission** : isolation simple à raisonner, mais latence et coût de démarrage trop élevés pour les exercices courts.
- **Partager une instance entre des soumissions simultanées** : meilleure densité, mais une erreur de permissions ou un état serveur partagé pourrait exposer plusieurs apprenants.
- **Exécuter le SQL dans Adonis ou dans PostgreSQL** : rejeté; cela mettrait l’application et ses données dans le périmètre du code non fiable.

Le pool préchauffé borne la consommation et réduit la latence sans partager une instance entre soumissions concurrentes. Le fournisseur et les garanties concrètes d’isolation de l’environnement d’hébergement restent à valider avant tout déploiement; cette ADR ne les présume pas.
