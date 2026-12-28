# Migrer la base de Codojo de Neon vers Prisma Postgres

Ce guide décrit le basculement de la base PostgreSQL de production vers
Prisma Postgres, sans changer le code AdonisJS/Lucid ni le driver `pg`.

## Pourquoi deux connexions

Prisma Postgres expose deux points d’entrée qui partagent les mêmes
identifiants :

| Usage | Hôte | Variable Codojo |
| --- | --- | --- |
| Application (requêtes HTTP, modèles Lucid) | `pooled.db.prisma.io` | `DATABASE_URL` |
| Migrations, seeds et administration | `db.prisma.io` | dérivée de `DATABASE_URL` (ou `DIRECT_URL`) |

Le point d’entrée poolé utilise PgBouncer en mode transaction. Il ne conserve
pas l’état de session nécessaire aux verrous consultatifs des migrations
(`pg_advisory_lock`). C’est pourquoi `config/database.ts` expose deux
connexions Lucid :

- `postgres` (connexion par défaut de l’application) utilise `DATABASE_URL` ;
- `postgres_migrations` utilise `DIRECT_URL` si elle est fournie, sinon elle
  remplace automatiquement l’hôte `pooled.db.prisma.io` par
  `db.prisma.io`. Elle doit être sélectionnée avec
  `--connection=postgres_migrations` pour les migrations et les seeds.

Une seule variable `DATABASE_URL` suffit donc pour Prisma Postgres. Les
variables séparées `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` et
`DB_DATABASE` restent le fallback local/CI quand `DATABASE_URL` n’est pas
définie.

## 1. Créer la base Prisma Postgres

1. Créer un compte ou se connecter à <https://console.prisma.io>.
2. Créer un projet puis une base Prisma Postgres dans la région la plus proche
   de l’instance Render (par exemple l’Europe si Render est en Europe).
3. Ouvrir **Connect** sur la base :
   - copier la chaîne **directe** (`db.prisma.io`) ;
   - activer **Connection pooling** et copier la chaîne **poolée**
     (`pooled.db.prisma.io`).

Les deux chaînes ont la forme :

```text
postgres://USER:PASSWORD@pooled.db.prisma.io:5432/postgres?sslmode=require
postgres://USER:PASSWORD@db.prisma.io:5432/postgres?sslmode=require
```

L’offre Free inclut 200 000 opérations SQL par mois, 2 Go de stockage et
50 bases, sans carte bancaire. Une requête SQL (y compris `BEGIN`, `COMMIT`,
`ROLLBACK`) compte comme une opération. En cas de dépassement, les requêtes
sont bloquées jusqu’au mois suivant ou au passage au plan payant ; Prisma
accorde une fois 24 heures de grâce. Le plan Starter coûte 10 $/mois et inclut
1 million d’opérations, avec un plafond de dépense configurable.

## 2. Transférer les données depuis Neon

La copie doit être faite **avant** de lancer la nouvelle application sur la
base vierge, et les écritures doivent être arrêtées pendant le dump/restore.

> Si le compute Neon est encore suspendu à cause du quota dépassé, les
> connexions peuvent être refusées. Il faut alors attendre le reset mensuel de
> Neon ou passer temporairement l’organisation Neon sur le plan Launch
> (paiement à l’usage), le temps d’exporter, puis redescendre sur Free.

Prérequis : les outils `pg_dump` et `pg_restore` doivent être en version
**17.x** (Prisma Postgres tourne sur PostgreSQL 17). Vérifier avec :

```bash
pg_dump --version
pg_restore --version
```

Si les versions locales ne sont pas en 17.x, utiliser l’image Docker
`postgres:17` pour les commandes ci-dessous.

1. Vérifier la version, les extensions et la taille de la base source avec la
   chaîne **directe** (non poolée) de Neon :

   ```bash
   psql "$NEON_DIRECT_URL" \
     -c 'SHOW server_version;' \
     -c 'SELECT extname FROM pg_extension;' \
     -c "SELECT pg_size_pretty(pg_database_size(current_database()));"
   ```

   Codojo utilise `uuid-ossp` et `jsonb`, tous deux supportés par Prisma
   Postgres.

2. Arrêter les écritures sur l’ancienne application, puis exporter :

   ```bash
   pg_dump -Fc --no-owner --no-privileges \
     -d "$NEON_DIRECT_URL" \
     -f codojo.dump
   ```

3. Restaurer sur la chaîne **directe** de Prisma Postgres :

   ```bash
   pg_restore --no-owner --no-privileges \
     -d "$PRISMA_DIRECT_URL" \
     codojo.dump
   ```

   Ne pas relancer `pg_restore` sur une base partiellement restaurée : en cas
   d’échec, recréer une base vide et recommencer.

4. Vérifier les données restaurées :

   ```bash
   psql "$PRISMA_DIRECT_URL" \
     -c 'ANALYZE;' \
     -c 'SELECT count(*) FROM users;' \
     -c 'SELECT count(*) FROM exercises;'
   ```

   Le dump contient aussi la table `adonis_schema` de Lucid. Après le restore,
   il n’est pas nécessaire de lancer les migrations à la main : au premier
   démarrage sur Render, `bin/bootstrap.js` applique les migrations manquantes
   et le seed des exercices (idempotent), puis enregistre le marqueur `initial`
   dans `app_bootstrap_state`. Les démarrages suivants ignorent migrations et
   seed. Render Free n’a pas de Shell, donc ce bootstrap intégré à
   `startCommand` est la voie normale.

   Pour une base Prisma vide (sans dump), le même bootstrap crée le schéma et
   les exercices au premier démarrage. Pour préparer ou vérifier la base depuis
   un poste local, définir `DATABASE_URL` (ou `DIRECT_URL`) dans
   l’environnement du terminal puis exécuter, depuis la racine du dépôt :

   ```bash
   node ace migration:run --force --connection=postgres_migrations
   node ace db:seed --files database/seeders/exercice_seeder.ts --connection=postgres_migrations
   ```

   L’URL directe `db.prisma.io` est dérivée automatiquement de `DATABASE_URL`.

## 3. Configurer Render

Dans **Environment** du Web Service `codojo` sur Render, remplacer les
variables Neon par l’URL poolée de Prisma Postgres :

```env
DATABASE_URL=postgres://USER:PASSWORD@pooled.db.prisma.io:5432/postgres?sslmode=require
```

L’URL directe `db.prisma.io` utilisée par les migrations est dérivée
automatiquement de `DATABASE_URL`. Si besoin, `DIRECT_URL` peut être définie
explicitement avec la chaîne directe de Prisma Console. Les anciennes
variables `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` et `DB_DATABASE` ne
sont plus nécessaires en production et peuvent être supprimées.

Le Blueprint `render.yaml` fixe déjà `DB_POOL_MIN=0` et `DB_POOL_MAX=5` pour
une instance Free unique. Les connexions inactives sont ainsi libérées et les
tentatives de connexion échouent après 30 secondes au lieu de bloquer
indéfiniment.

## 4. Redéployer et vérifier

1. Déclencher un déploiement Render.
2. Vérifier les logs : au premier démarrage, `bin/bootstrap.js` exécute les
   migrations et le seed des exercices puis pose le marqueur `initial` dans
   `app_bootstrap_state`. Aux démarrages suivants, il saute migrations et seed
   et lance directement `node bin/server.js`.
3. Tester `https://codojo.ekodevs.com/health`, puis une connexion et quelques
   pages de l’application.
4. Surveiller la consommation d’opérations dans la Console Prisma Postgres.
5. Conserver Neon quelques jours comme filet de sécurité, puis supprimer
   l’ancienne base ou revenir sur Free une fois la migration validée.

## Retour arrière

Si un problème bloquant apparaît, remettre l’ancienne `DATABASE_URL` de Neon
(ou les anciennes variables `DB_*`) dans Render et redéployer. Aucune migration
de schéma destructrice n’est introduite par ce changement d’hébergement.
