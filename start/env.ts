/*
|--------------------------------------------------------------------------
| Environment variables service
|--------------------------------------------------------------------------
|
| The `Env.create` method creates an instance of the Env service. The
| service validates the environment variables and also cast values
| to JavaScript data types.
|
*/

import { Env } from '@adonisjs/core/env'

export default await Env.create(new URL('../', import.meta.url), {
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  PORT: Env.schema.number.optional(),
  APP_KEY: Env.schema.string(),
  HOST: Env.schema.string.optional({ format: 'host' }),
  LOG_LEVEL: Env.schema.string(),
  // ENV_PATH: Env.schema.string(),
  DOMAIN: Env.schema.string.optional(),
  PUBLIC_APP_URL: Env.schema.string.optional(),
  /*
  |----------------------------------------------------------
  | Variables for configuring session package
  |----------------------------------------------------------
  */
  SESSION_DRIVER: Env.schema.enum(['cookie', 'memory'] as const),
  CODE_EXECUTION_CONCURRENCY: Env.schema.number.optional(),

  /*
  |----------------------------------------------------------
  | Variables for configuring database connection
  |----------------------------------------------------------
  */
  // Prisma-style URLs. DATABASE_URL is the pooled URL used by the app; the
  // direct URL for migrations is taken from DIRECT_URL or derived from
  // pooled.db.prisma.io when omitted.
  DATABASE_URL: Env.schema.string.optional(),
  DIRECT_URL: Env.schema.string.optional(),
  // Legacy/local split variables, used when DATABASE_URL is not set.
  DB_HOST: Env.schema.string.optional({ format: 'host' }),
  DB_PORT: Env.schema.number.optional(),
  DB_USER: Env.schema.string.optional(),
  DB_PASSWORD: Env.schema.string.optional(),
  DB_DATABASE: Env.schema.string.optional(),
  DB_POOL_MIN: Env.schema.number.optional(),
  DB_POOL_MAX: Env.schema.number.optional(),

  /*
  |----------------------------------------------------------
  | Variables for configuring ally package
  |----------------------------------------------------------
  */
  GITHUB_CLIENT_ID: Env.schema.string(),
  GITHUB_CLIENT_SECRET: Env.schema.string(),
  ADMIN_EMAIL: Env.schema.string.optional(),
  SEED_TEST_USER_PASSWORD: Env.schema.string.optional(),

  REDIS_HOST: Env.schema.string({ format: 'host' }),
  REDIS_PORT: Env.schema.number(),
  REDIS_PASSWORD: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | Variables for configuring email service
  |----------------------------------------------------------
  */
  MAIL_DRIVER: Env.schema.enum.optional(['smtp', 'resend', 'json'] as const),
  MAIL_FROM_ADDRESS: Env.schema.string.optional(),
  MAIL_FROM_NAME: Env.schema.string.optional(),
  MAIL_REPLY_TO: Env.schema.string.optional(),
  RESEND_API_KEY: Env.schema.string.optional(),
  SMTP_HOST: Env.schema.string.optional(),
  SMTP_PORT: Env.schema.number.optional(),
  SMTP_USERNAME: Env.schema.string.optional(),
  SMTP_PASSWORD: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | Variables for configuring the mail package
  |----------------------------------------------------------
  */
  DB_SSL_CA: Env.schema.string.optional(),
  DB_SSL_KEY: Env.schema.string.optional(),
  DB_SSL_CERT: Env.schema.string.optional(),
})
