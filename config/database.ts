import fs from 'node:fs'
import path from 'node:path'
import env from '#start/env'
import { defineConfig } from '@adonisjs/lucid'

const isLocalHost = (host: string) =>
  host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0'

const getSslConfig = (host: string) => {
  if (isLocalHost(host) && env.get('NODE_ENV') !== 'production') {
    return false
  }

  const sslConfig: Record<string, string | undefined> = {}

  const caPath = env.get('DB_SSL_CA')
  const keyPath = env.get('DB_SSL_KEY')
  const certPath = env.get('DB_SSL_CERT')

  try {
    if (caPath) {
      const caFile = fs.readFileSync(path.resolve('ssl_certs', caPath))
      sslConfig.ca = caFile.toString()
    }

    if (keyPath) {
      const keyFile = fs.readFileSync(path.resolve('ssl_certs', keyPath))
      sslConfig.key = keyFile.toString()
    }

    if (certPath) {
      const certFile = fs.readFileSync(path.resolve('ssl_certs', certPath))
      sslConfig.cert = certFile.toString()
    }
  } catch (error) {
    console.error('Error reading SSL files:', error)
  }

  return {
    rejectUnauthorized: false,
    ...(Object.keys(sslConfig).length > 0 ? sslConfig : {}),
  }
}

const getHostFromUrl = (connectionString: string) => {
  try {
    return new URL(connectionString).hostname
  } catch {
    throw new Error('Invalid database URL: DATABASE_URL/DIRECT_URL must be a valid postgres:// URL')
  }
}

// Prisma Postgres exposes the same credentials on pooled.db.prisma.io (app)
// and db.prisma.io (migrations/admin). Derive the direct host so a single
// DATABASE_URL is enough.
const deriveDirectUrl = (connectionString: string) => {
  const url = new URL(connectionString)
  if (url.hostname === 'pooled.db.prisma.io') {
    url.hostname = 'db.prisma.io'
    return url.toString()
  }
  return connectionString
}

const getLegacyConnection = (host: string | undefined) => {
  const port = env.get('DB_PORT')
  const user = env.get('DB_USER')
  const database = env.get('DB_DATABASE')
  const missing = [
    !host && 'DB_HOST',
    port === undefined && 'DB_PORT',
    !user && 'DB_USER',
    !database && 'DB_DATABASE',
  ].filter(Boolean)

  if (missing.length > 0) {
    throw new Error(
      `Database configuration is incomplete: set DATABASE_URL, or define ${missing.join(', ')}.`
    )
  }

  return {
    host: host!,
    port: port!,
    user: user!,
    password: env.get('DB_PASSWORD'),
    database: database!,
    ssl: getSslConfig(host!),
  }
}

const createConnection = (connectionString: string | undefined, fallbackHost?: string) => {
  if (connectionString) {
    return {
      connectionString,
      ssl: getSslConfig(getHostFromUrl(connectionString)),
    }
  }
  return getLegacyConnection(fallbackHost)
}

const defaultPoolMin = 0
const defaultPoolMax = env.get('NODE_ENV') === 'test' ? 1 : 10
const poolMin = Math.max(0, env.get('DB_POOL_MIN', defaultPoolMin))
const poolMax = Math.max(poolMin, env.get('DB_POOL_MAX', defaultPoolMax))

const databaseUrl = env.get('DATABASE_URL')
const migrationUrl =
  env.get('DIRECT_URL') ?? (databaseUrl ? deriveDirectUrl(databaseUrl) : undefined)
const legacyHost = env.get('DB_HOST')

// Keep migrations on a separate, direct connection. Poolers in transaction
// mode (Prisma Postgres PgBouncer, Neon pooler) do not preserve the session
// state required by migration advisory locks.
const dbConfig = defineConfig({
  connection: 'postgres',
  connections: {
    postgres: {
      client: 'pg',
      connection: createConnection(databaseUrl, legacyHost),
      pool: {
        min: poolMin,
        max: poolMax,
        acquireTimeoutMillis: 30_000,
        createTimeoutMillis: 30_000,
        idleTimeoutMillis: 60_000,
      },
      migrations: {
        naturalSort: true,
        paths: ['database/migrations'],
      },
    },
    postgres_migrations: {
      client: 'pg',
      connection: createConnection(migrationUrl, legacyHost),
      pool: {
        min: 0,
        max: 1,
        acquireTimeoutMillis: 30_000,
        createTimeoutMillis: 30_000,
        idleTimeoutMillis: 60_000,
      },
      migrations: {
        naturalSort: true,
        paths: ['database/migrations'],
      },
    },
  },
})

export default dbConfig
