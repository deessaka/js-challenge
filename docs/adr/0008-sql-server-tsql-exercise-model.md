---
status: accepted
---

# Exercices SQL Server en T-SQL

Les supports pédagogiques de référence enseignent T-SQL sur SQL Server et AdventureWorks2025. Codojo retient SQL Server comme moteur d’évaluation SQL plutôt que SQLite : SQLite ne peut pas exécuter fidèlement les commandes et notions SQL Server des cours, notamment `TOP`, `GO`, `TRY...CATCH`, les procédures, les vues système et les outils DBA.

Un exercice SQL Server possède un dialecte T-SQL et un mode d’évaluation explicite. Le **mode requête** compare les résultats produits, jamais le texte de la réponse; le **mode script** vérifie l’état obtenu après exécution; un **laboratoire DBA** décrit des observations ou interactions de serveur, notamment multi-sessions, et n’est pas supposé être un simple test de script. Les contrats restent versionnés et déclaratifs pour les cas ordinaires, en cohérence avec l’ADR-0003; les évaluateurs complexes restent versionnés dans le dépôt.

Le parcours suit les trois supports : interrogations de base, requêtes relationnelles et analytiques, scripts et objets de base de données, puis laboratoires DBA. Les exercices de performance évaluent des propriétés contrôlables — résultat, plan ou présence/configuration d’un index — et non une durée murale dépendante de la machine. AdventureWorks2025 est le modèle pédagogique; les fixtures d’évaluation peuvent en être un sous-ensemble déterministe conservant les schémas et relations employés par les cours.

## Options considérées

- **SQLite seul** : plus léger à lancer, mais impose de réécrire le T-SQL et ne couvre pas les fonctions ni observations DBA SQL Server présentes dans les supports.
- **Plusieurs dialectes dès le départ** : étend le périmètre sans bénéfice pour le cursus fourni et multiplie les comportements à spécifier et vérifier.

## Conséquences

Le glossaire définit désormais l’Exercice sans le limiter à JavaScript, et distingue variante d’exercice, dialecte SQL, mode requête, mode script et laboratoire DBA. Les contrats doivent représenter des résultats relationnels, des états de base et des observations, pas seulement l’interface d’une fonction. La version SQL Server et son niveau de compatibilité devront être épinglés pour la publication d’exercices; le nom AdventureWorks2025 ne suffit pas à déduire la version du moteur.
