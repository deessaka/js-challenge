# Déployer une Application AdonisJS + Inertia sur Render

Ce guide détaille les étapes et les solutions pour déployer une application AdonisJS avec Inertia sur la plateforme Render.

La base de production cible est Prisma Postgres. Pour le basculement depuis Neon et le transfert des données, voir [Migrer la base vers Prisma Postgres](./migrate_to_prisma_postgres.md).

## Prérequis

- Une application AdonisJS avec Inertia
- Un compte Render
- Un compte GitHub (si vous utilisez l'authentification OAuth)

## Configuration Initiale

### 1. Configuration du fichier render.yaml

Créez un fichier `render.yaml` à la racine de votre projet :

```yaml
services:
  - type: web
    name: codojo
    runtime: node
    buildCommand: npm ci --include=dev && npm run build && npx vite build
    # Render Free : ni Shell ni preDeployCommand. Le bootstrap exécute les
    # migrations et le seed uniquement au premier démarrage, puis pose un
    # marqueur en base pour les ignorer aux démarrages suivants.
    startCommand: cd build && node bin/bootstrap.js && exec node bin/server.js
    healthCheckPath: /health
    envVars:
      - key: TZ
        value: UTC
      - key: HOST
        value: 0.0.0.0
      - key: PORT
        value: 10000
      - key: LOG_LEVEL
        value: info
      - key: DOMAIN
        value: https://codojo.ekodevs.com
      - key: PUBLIC_APP_URL
        value: https://codojo.ekodevs.com
      - key: NODE_ENV
        value: production
      - key: SESSION_DRIVER
        value: cookie
      # Variables sensibles synchronisées depuis le dashboard Render
      - key: APP_KEY
        sync: false
      # Prisma Postgres : URL poolée complète (l’URL directe est dérivée)
      - key: DATABASE_URL
        sync: false
      - key: DB_POOL_MIN
        value: 0
      - key: DB_POOL_MAX
        value: 5
      - key: GITHUB_CLIENT_ID
        sync: false
      - key: GITHUB_CLIENT_SECRET
        sync: false
```

## Configuration du Déploiement Automatique

### 1. Configuration du Webhook Render

1. Dans le dashboard Render, allez dans votre service
2. Cliquez sur "Settings"
3. Faites défiler jusqu'à "Deploy Hook"
4. Cliquez sur "Add Deploy Hook" pour générer une URL
5. Copiez l'URL générée

### 2. Configuration des Secrets GitHub

1. Dans votre dépôt GitHub, allez dans "Settings" > "Secrets and variables" > "Actions"
2. Ajoutez un nouveau secret :
   - Nom : `RENDER_DEPLOY_HOOK_URL`
   - Valeur : L'URL du webhook Render copiée précédemment

### 3. Workflow GitHub Actions

Le workflow `.github/workflows/production.yml` est configuré pour :

1. Exécuter les tests et la vérification de types
2. Construire l'application
3. Déclencher un déploiement sur Render via webhook

La CI est déclenchée lorsque :

- Une Pull Request cible `develop` ou `main`
- Un push est effectué sur `develop` ou `main`

Le déploiement de production est déclenché uniquement après un push validé sur `main`. La staging doit être reliée séparément à `develop` avec son propre service et son propre Deploy Hook.

## Limites du Free Tier

Le Web Service Free est adapté à un pilote ou à une staging publique, mais il peut se mettre en veille après une période d’inactivité et le premier accès peut donc être plus lent. Le quota d’heures gratuites doit également être surveillé. Il ne faut pas le présenter comme une disponibilité de production garantie.

Render Free ne fournit ni Shell ni `preDeployCommand`. Au premier démarrage, `bin/bootstrap.js` lance donc les migrations et le seed des exercices sur la connexion directe (`--connection=postgres_migrations`), puis enregistre un marqueur dans la table `app_bootstrap_state`. Les démarrages suivants lisent ce marqueur et démarrent directement le serveur, sans relancer migrations ni seed. Le seed des exercices est également idempotent, ce qui couvre un redémarrage interrompu pendant l’initialisation. Les migrations suivantes peuvent être appliquées depuis un poste local avec la chaîne directe (`DATABASE_URL`/`DIRECT_URL`), sans dépendre du Shell Render.

## Variables runtime obligatoires

`start/env.ts` valide les variables au démarrage du processus Adonis. Les variables suivantes doivent donc exister dans l’onglet **Environment** du Web Service Render, et pas uniquement dans `buildCommand` :

```env
APP_KEY=<généré ou saisi comme secret Render>
GITHUB_CLIENT_ID=<secret OAuth GitHub>
GITHUB_CLIENT_SECRET=<secret OAuth GitHub>
REDIS_HOST=<host interne du service Redis>
REDIS_PORT=<port interne du service Redis>
DATABASE_URL=postgres://USER:PASSWORD@pooled.db.prisma.io:5432/postgres?sslmode=require
```

`DATABASE_URL` est l’URL poolée fournie par Prisma Console. Pour les migrations et commandes d’administration, l’application utilise `DIRECT_URL` si elle est définie ; sinon elle dérive automatiquement l’URL directe `db.prisma.io` à partir de `DATABASE_URL` quand l’hôte est `pooled.db.prisma.io`.

En local et en CI, les variables séparées `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` et `DB_DATABASE` restent supportées quand `DATABASE_URL` n’est pas définie. `DB_POOL_MIN` vaut `0` par défaut et `DB_POOL_MAX` vaut `10` (`5` sur Render Free).

Les valeurs factices injectées dans `buildCommand` servent uniquement à permettre la compilation de `node ace build` et de Vite. Elles ne remplacent jamais les variables runtime. Si Render affiche `EnvValidationException` après un build réussi, ouvrir le service Web, vérifier ces noms exactement et sauvegarder les secrets manquants avant de relancer le déploiement.

`APP_KEY` doit être stable entre les déploiements : utiliser `generateValue: true` lors de la création par Blueprint ou saisir une valeur secrète persistante dans Render. Il ne faut jamais générer une nouvelle clé à chaque démarrage.

Pour un service Redis déclaré dans le Blueprint, utiliser les propriétés Render du service (`property: host` et `property: port`, ou `property: connectionString` si le type de service l’impose). Le service Redis et le Web Service doivent appartenir au même Blueprint/environnement.

## Difficultés Rencontrées et Solutions

### 0. EnvValidationException après un build réussi

**Symptôme** : le build produit `build/ssr/*.js`, puis Adonis échoue avec `Missing environment variable "APP_KEY"`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `REDIS_HOST` ou `REDIS_PORT`.

**Cause** : les variables présentes dans la commande de build ne sont pas automatiquement des variables runtime du Web Service. Les secrets `sync: false` doivent être renseignés dans le Dashboard Render. Un Blueprint mis à jour ne remplit pas les secrets manuels à la place de l’utilisateur.

**Solution** : renseigner toutes les variables obligatoires dans **Environment**, vérifier que le Blueprint est bien synchronisé avec le bon service, puis relancer le déploiement. Ne pas affaiblir `start/env.ts` pour masquer une configuration de production incomplète.

### 1. Erreur de Build Vite

**Problème** : Le manifest Vite manquant en production

```
ENOENT: no such file or directory, open 'public/assets/vite/manifest.json'
```

**Solution** :

- Ajouter `vite build` dans la commande de build
- S'assurer que les dépendances de développement sont installées avec `--include=dev`

### 2. Mode Production

**Problème** : Erreur avec le flag `--production`

```
Unknown flag '--production'. The mentioned flag is not accepted by the command
```

**Solution** :

- Retirer le flag `--production` de la commande `node ace build`
- Utiliser la variable d'environnement `NODE_ENV=production` à la place

### 3. Configuration OAuth GitHub

**Problème** : URLs de callback différentes entre développement et production

**Solution** :

1. Créer deux applications OAuth GitHub :
   - Une pour le développement (localhost:3333)
   - Une pour la production (codojo.ekodevs.com)

**Configuration GitHub OAuth pour la Production :**

1. Aller sur https://github.com/settings/applications
2. Créer une nouvelle application OAuth
3. Configurer les URLs :
   - Homepage URL : `https://codojo.ekodevs.com`
   - Authorization callback URL : `https://codojo.ekodevs.com/oauth/github/callback`

**Variables d'Environnement Requises :**

```env
DOMAIN=https://codojo.ekodevs.com
GITHUB_CLIENT_ID=[votre_client_id]
GITHUB_CLIENT_SECRET=[votre_client_secret]
OAUTH_GITHUB_CALLBACK_URL=https://codojo.ekodevs.com/oauth/github/callback
```

**Important :**

- Les URLs doivent correspondre exactement entre GitHub OAuth et vos variables d'environnement
- Assurez-vous que le protocole (https) est correct
- Vérifiez qu'il n'y a pas de slash trailing à la fin des URLs

## Configuration Finale

### Variables d'Environnement Essentielles

```env
NODE_ENV=production
HOST=0.0.0.0
PORT=10000
DOMAIN=https://codojo.ekodevs.com
PUBLIC_APP_URL=https://codojo.ekodevs.com
SESSION_DRIVER=cookie
```

### Process de Build et de démarrage

Le process sur Render Free suit ces étapes :

1. Installation des dépendances (incluant dev) : `npm ci --include=dev`
2. Build de l'application AdonisJS : `npm run build`
3. Build des assets Vite : `npx vite build`
4. Bootstrap puis démarrage du serveur compilé depuis `build/` : `cd build && node bin/bootstrap.js && exec node bin/server.js`

Au tout premier démarrage sur une base vide, `bin/bootstrap.js` exécute :

```bash
node bin/console.js migration:run --force --connection=postgres_migrations
node bin/console.js db:seed --files database/seeders/exercice_seeder.js --connection=postgres_migrations
```

Une fois ces deux commandes réussies, le script insère le marqueur `initial` dans `app_bootstrap_state`. Aux démarrages suivants, il constate la présence du marqueur et ne relance ni migration ni seed. Aucun Shell Render n’est requis : tout se passe dans `startCommand`.

Avec `NODE_ENV=production`, le seeder du compte utilisateur de test est automatiquement ignoré : le bootstrap ne crée donc pas `ekodev_user` en production. Vérifier que `NODE_ENV` est bien défini sur `production` dans les variables d’environnement Render.

Rappel : exécuter les migrations et les seeds sur la connexion `postgres_migrations` (hôte direct `db.prisma.io`), jamais sur la connexion poolée `postgres`. Le pooler en mode transaction ne conserve pas les verrous de session nécessaires aux migrations.

### Health Check

Un endpoint `/health` est configuré pour permettre à Render de vérifier l'état de l'application.

## Bonnes Pratiques

1. **Sécurité** :
   - Ne jamais commiter les variables sensibles
   - Utiliser `sync: false` dans render.yaml pour les variables sensibles
   - Configurer les variables sensibles via le dashboard Render

2. **Performance** :
   - Optimiser le build en production
   - Utiliser le mode production pour Vite et AdonisJS

3. **Maintenance** :
   - Garder les dépendances à jour
   - Surveiller les logs sur Render pour détecter les problèmes
   - Configurer des alertes sur Render

## Conclusion

Le déploiement d'une application AdonisJS + Inertia sur Render nécessite une attention particulière à la configuration du build et des variables d'environnement. Les principales difficultés concernent la génération des assets Vite et la configuration OAuth, mais une fois correctement configuré, le déploiement devient automatique et fiable.
