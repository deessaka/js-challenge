# Codojo

Ce contexte décrit le vocabulaire métier partagé entre l’expérience d’apprentissage et le panel d’administration. Il distingue les comptes, les contenus pédagogiques, la progression et les opérations réservées aux administrateurs.

## Frontières du produit

**Client terminal** : interface principale des apprenants. Le catalogue, l’édition locale, les tests et les soumissions passent par la commande `codojo` et l’API v1.

**Éditeur intégré** : vue principale du client terminal dans laquelle l’apprenant écrit sa solution sans quitter Codojo. Elle garantit une saisie, une navigation et un rendu cohérents sur les plateformes prises en charge.
_Avoid_: Mini-éditeur, champ de code, faux Vim.

**Mode Normal** : état de l’éditeur intégré dans lequel les touches déclenchent des déplacements ou des opérations sur la solution sans insérer de texte.
_Avoid_: Mode navigation, mode commande.

**Mode Insertion** : état de l’éditeur intégré dans lequel les caractères saisis sont ajoutés à la solution.
_Avoid_: Mode saisie, édition libre.

**Vue terminal** : écran exclusif du client terminal consacré à une activité : catalogue, consignes, édition, tests ou aide. Une seule vue terminal reçoit les commandes clavier à un instant donné.
_Avoid_: Onglet, panneau, page.

**Console de debug** : exécution de la solution sans les tests d'exercice, déclenchée depuis l'éditeur intégré avec `Ctrl+T`, qui capture et affiche les journaux de l'apprenant. Les assertions restent réservées à la soumission officielle.
_Avoid_: Dry-run, test local, exécution rapide.

**Espace de travail virtualisé** : persistance transparente de la solution en cours hors du répertoire courant de l'apprenant, dans le répertoire d'état de la plateforme, avec un document unique par exercice. Aucun fichier d'exercice n'est créé dans les dossiers de l'utilisateur.
_Avoid_: Fichier local, fichier principal, workspace physique.

**Portail Web** : plan de contrôle réservé à l’inscription, l’authentification, la sécurité du compte, la gestion des tokens CLI et l’administration. Il ne fournit plus d’atelier d’apprentissage.

## Comptes et accès

**Utilisateur** : personne inscrite qui utilise Codojo pour résoudre des exercices et conserver sa progression.
_Avoid_: Compte, membre, client.

**Administrateur** : utilisateur autorisé à gérer les utilisateurs, le catalogue d’exercices et les opérations administratives courantes.
_Avoid_: Modérateur, opérateur.

**Super administrateur** : administrateur autorisé à gérer les rôles, effectuer les opérations destructives ou sensibles et réinitialiser une progression.
_Avoid_: Propriétaire, root.

**Suspension** : état réversible qui empêche un utilisateur d’accéder à l’application sans supprimer son historique.
_Avoid_: Bannissement, suppression, désactivation définitive.

**Action sensible** : opération qui modifie les droits, l’accès, la progression ou la disponibilité d’un contenu et qui doit être confirmée et journalisée.
_Avoid_: Action critique, mutation admin.

## Catalogue pédagogique

**Exercice** : unité pédagogique composée d’un énoncé, d’un niveau de difficulté et de règles de progression. Un exercice peut proposer une ou plusieurs variantes d’exercice.
_Avoid_: Challenge dans le code métier, leçon, problème.

**Variante d’exercice** : forme d’un exercice proposée dans un langage ou un dialecte donné, avec ses consignes et son contrat d’évaluation.
_Avoid_: Version de solution.

**Dialecte SQL** : variante du langage SQL dont la syntaxe ou le comportement dépend du moteur de base de données. T-SQL est le dialecte de SQL Server.
_Avoid_: SQL générique lorsqu’une syntaxe propre à un moteur est requise.

**Mode requête** : mode d’exercice où la réponse est une requête SQL et où le résultat produit détermine sa conformité.
_Avoid_: Comparaison du texte SQL.

**Mode script** : mode d’exercice où la réponse est un script SQL et où les changements d’état obtenus déterminent sa conformité.
_Avoid_: Exécution sur une base persistante.

**Laboratoire DBA** : activité pédagogique qui porte sur le fonctionnement ou l’observation d’un serveur de base de données, parfois au moyen de plusieurs sessions.
_Avoid_: Exercice de requête simple.

**Exercice brouillon** : exercice en préparation, invisible pour les apprenants et non pris en compte dans le parcours public.
_Avoid_: Draft dans les libellés utilisateur.

**Exercice publié** : exercice disponible dans le catalogue public et pouvant être débloqué par les apprenants.
_Avoid_: Actif, visible, live.

**Exercice archivé** : exercice retiré du catalogue et du déverrouillage futur, dont les anciennes solutions, scores et statistiques sont conservés.
_Avoid_: Supprimé, désactivé.

**Difficulté** : niveau de complexité pédagogique utilisé pour présenter et valoriser un exercice.
_Avoid_: Rang, grade.

**Prérequis** : exercice ou condition qui doit être satisfait avant qu’un autre exercice puisse être débloqué.
_Avoid_: Dépendance technique, parent.

Lorsqu’aucun prérequis explicite n’est défini, l’exercice publié précédent par numéro est le prérequis implicite. Le premier exercice publié est toujours accessible.

**Contrat d’exercice** : description structurée et versionnée des entrées, du comportement, des résultats attendus et des cas limites qui définit ce qu’une solution doit respecter. Selon le mode, il peut décrire le comportement d’une fonction, un résultat de requête, un état de base de données ou des observations de laboratoire.
_Avoid_: Script de test saisi par un administrateur.

**Version de contrat** : état brouillon, publié ou archivé d’un contrat d’exercice. Une seule version publiée définit l’évaluation active d’un exercice.

**Évaluateur** : composant autorisé qui transforme un contrat d’exercice en vérification d’une solution. Un évaluateur complexe est versionné dans le dépôt et sélectionnable, mais son code n’est pas éditable depuis le portail Web.

**Test d’exercice** : cas de vérification dérivé d’une version de contrat publiée. Il peut vérifier une valeur de retour, un résultat de requête, un état de base de données ou une observation de laboratoire. Les anciens tests versionnés dans Git restent une compatibilité de migration jusqu’à la conversion de leur exercice.
_Avoid_: Test admin, script libre.

## Progression et administration

**Progression** : état d’avancement d’un utilisateur dans le parcours séquentiel des exercices.
_Avoid_: Score, historique.

**Réinitialisation de progression** : opération réservée au super administrateur qui supprime ou remet à zéro la progression d’un utilisateur après confirmation et justification.
_Avoid_: Reset silencieux, purge.

**Journal d’activité** : historique des actions sensibles réalisées par les administrateurs, avec acteur, cible, action, raison et date.
_Avoid_: Logs de debug, audit log dans les écrans utilisateurs.

**Catalogue public** : ensemble des exercices publiés et non archivés qui peuvent être présentés et débloqués par les apprenants.
_Avoid_: Liste des exercices, bibliothèque.
