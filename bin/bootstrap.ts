/*
|--------------------------------------------------------------------------
| One-time Render bootstrap
|--------------------------------------------------------------------------
|
| Render Free has no Shell or preDeployCommand. On the very first boot, this
| script runs the database migrations and the exercise seed, then records a
| marker in the database. Later boots only read that marker and skip both.
|
*/

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Client } from 'pg'
import env from '#start/env'

const BOOTSTRAP_KEY = 'initial'
const BOOTSTRAP_LOCK_KEY = 918_273_645

const isLocalHost = (host: string) =>
  host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0'

const getSslConfig = (host: string | undefined) => {
  if (!host || (isLocalHost(host) && env.get('NODE_ENV') !== 'production')) {
    return false
  }
  return { rejectUnauthorized: false }
}

const getHost = (connectionString: string) => {
  try {
    return new URL(connectionString).hostname
  } catch {
    throw new Error('Invalid database URL: DATABASE_URL/DIRECT_URL must be a valid postgres:// URL')
  }
}

const deriveDirectUrl = (connectionString: string) => {
  const url = new URL(connectionString)
  if (url.hostname === 'pooled.db.prisma.io') {
    url.hostname = 'db.prisma.io'
    return url.toString()
  }
  return connectionString
}

const createClient = () => {
  const databaseUrl = env.get('DATABASE_URL')
  const directUrl = env.get('DIRECT_URL') || (databaseUrl ? deriveDirectUrl(databaseUrl) : undefined)

  if (directUrl) {
    return new Client({
      connectionString: directUrl,
      ssl: getSslConfig(getHost(directUrl)),
    })
  }

  const host = env.get('DB_HOST')
  const port = env.get('DB_PORT')
  const user = env.get('DB_USER')
  const database = env.get('DB_DATABASE')
  const missing = [
    !host && 'DB_HOST',
    !port && 'DB_PORT',
    !user && 'DB_USER',
    !database && 'DB_DATABASE',
  ].filter(Boolean)

  if (missing.length > 0) {
    throw new Error(
      `Database configuration is incomplete: set DATABASE_URL, or define ${missing.join(', ')}.`
    )
  }

  return new Client({
    host,
    port: Number(port),
    user,
    password: env.get('DB_PASSWORD'),
    database,
    ssl: getSslConfig(host),
  })
}

const runAce = (args: string[]) => {
  const compiledConsole = resolve('bin/console.js')
  const useCompiledConsole = existsSync(compiledConsole)
  const consolePath = useCompiledConsole ? compiledConsole : resolve('bin/console.ts')
  const nodeArgs = useCompiledConsole ? [] : process.execArgv

  console.log(`[bootstrap] Running: node bin/console.js ${args.join(' ')}`)
  const result = spawnSync(process.execPath, [...nodeArgs, consolePath, ...args], {
    env: process.env,
    stdio: 'inherit',
  })

  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status ?? 'unknown'}): ${args.join(' ')}`)
  }
}

const main = async () => {
  const client = createClient()

  try {
    await client.connect()
  } catch (error) {
    console.error('[bootstrap] Unable to connect to the database:', error)
    process.exitCode = 1
    return
  }

  let lockAcquired = false
  try {
    await client.query('SELECT pg_advisory_lock($1)', [BOOTSTRAP_LOCK_KEY])
    lockAcquired = true

    const table = await client.query(
      `SELECT to_regclass('public.app_bootstrap_state') AS table_name`
    )
    let bootstrapped = false

    if (table.rows[0]?.table_name) {
      const marker = await client.query('SELECT 1 FROM app_bootstrap_state WHERE key = $1', [
        BOOTSTRAP_KEY,
      ])
      bootstrapped = (marker.rowCount ?? 0) > 0
    }

    if (bootstrapped) {
      console.log('[bootstrap] Already initialized; skipping migrations and seed.')
      return
    }

    console.log('[bootstrap] First initialization: running migrations and seed...')
    runAce(['migration:run', '--force', '--connection=postgres_migrations'])

    const seedFiles = ['database/seeders/exercice_seeder.js', 'database/seeders/exercice_seeder.ts']
    const seedFile = seedFiles.find((file) => existsSync(resolve(file)))
    if (!seedFile) throw new Error('Exercise seeder not found')

    runAce(['db:seed', '--files', seedFile, '--connection=postgres_migrations'])

    await client.query(
      `INSERT INTO app_bootstrap_state (key, completed_at)
       VALUES ($1, NOW())
       ON CONFLICT (key) DO NOTHING`,
      [BOOTSTRAP_KEY]
    )
    console.log('[bootstrap] Initialization complete.')
  } finally {
    if (lockAcquired) {
      await client.query('SELECT pg_advisory_unlock($1)', [BOOTSTRAP_LOCK_KEY]).catch(() => {})
    }
    await client.end().catch(() => {})
  }
}

main().catch((error) => {
  console.error('[bootstrap] Initialization failed:', error)
  process.exitCode = 1
})
