import type {
  ApiUser,
  Challenge,
  ChallengeListResponse,
  ProgressSummary,
  Submission,
} from './types.js'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly payload?: unknown
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface ApiClientOptions {
  fetch?: typeof fetch
  timeoutMs?: number
  maxAttempts?: number
  retryDelaysMs?: number[]
  maxRetryAfterSeconds?: number
  wait?: (ms: number) => Promise<void>
  now?: () => number
}

interface ApiEnvelope<T> {
  data: T
}

interface AttemptResult {
  response: Response
  text: string
}

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_ATTEMPTS = 3
const DEFAULT_RETRY_DELAYS_MS = [500, 1_000]
const DEFAULT_MAX_RETRY_AFTER_SECONDS = 5
const RETRYABLE_STATUSES = new Set([502, 503, 504])

const defaultWait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })

export class ApiClient {
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number
  private readonly maxAttempts: number
  private readonly retryDelaysMs: number[]
  private readonly maxRetryAfterSeconds: number
  private readonly wait: (ms: number) => Promise<void>
  private readonly now: () => number

  constructor(
    private readonly baseUrl: string,
    private readonly getToken: () => string | undefined | Promise<string | undefined>,
    private readonly clientVersion = 'unknown',
    options: ApiClientOptions = {}
  ) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init))
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
    this.maxRetryAfterSeconds =
      options.maxRetryAfterSeconds ?? DEFAULT_MAX_RETRY_AFTER_SECONDS
    this.wait = options.wait ?? defaultWait
    this.now = options.now ?? (() => Date.now())
  }

  async getMe(): Promise<ApiUser> {
    return this.request<ApiEnvelope<ApiUser>>('/api/v1/me').then((response) => response.data)
  }

  async listChallenges(page = 1, perPage = 200): Promise<ChallengeListResponse> {
    return this.request<ChallengeListResponse>(`/api/v1/challenges?page=${page}&perPage=${perPage}`)
  }

  async listAllChallenges(): Promise<ChallengeListResponse> {
    const first = await this.listChallenges(1, 50)
    const data = [...first.data]
    for (let page = 2; page <= first.meta.lastPage; page += 1) {
      const next = await this.listChallenges(page, 50)
      data.push(...next.data)
    }
    return { data, meta: { ...first.meta, perPage: data.length, currentPage: 1, lastPage: 1 } }
  }

  async getChallenge(slug: string): Promise<Challenge> {
    return this.request<ApiEnvelope<Challenge>>(
      `/api/v1/challenges/${encodeURIComponent(slug)}`
    ).then((response) => response.data)
  }

  async getProgress(): Promise<ProgressSummary> {
    return this.request<ApiEnvelope<ProgressSummary>>('/api/v1/progress').then(
      (response) => response.data
    )
  }

  async getNextChallenge(): Promise<Challenge | null> {
    return this.request<ApiEnvelope<Challenge | null>>('/api/v1/recommendations/next').then(
      (response) => response.data
    )
  }

  async createSubmission(input: {
    challengeId: string
    code: string
    idempotencyKey?: string
    dryRun?: boolean
  }): Promise<Submission> {
    const retryable = input.dryRun === true || Boolean(input.idempotencyKey)
    return this.request<ApiEnvelope<Submission>>(
      '/api/v1/submissions',
      {
        method: 'POST',
        body: JSON.stringify({
          ...input,
          language: 'javascript',
          client: 'terminal',
          clientVersion: this.clientVersion,
        }),
      },
      retryable
    ).then((response) => response.data)
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    retryable = (init.method ?? 'GET').toUpperCase() === 'GET'
  ): Promise<T> {
    const headers = new Headers(init.headers)
    headers.set('Accept', 'application/json')
    if (init.body) headers.set('Content-Type', 'application/json')

    const token = await this.getToken()
    if (token) headers.set('Authorization', `Bearer ${token}`)

    const url = `${this.baseUrl.replace(/\/$/, '')}${path}`
    const attempts = retryable ? this.maxAttempts : 1
    let lastError: ApiError | undefined

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const remainingAttempts = attempts - attempt - 1
      try {
        const { response, text } = await this.attempt(url, { ...init, headers })
        let payload: unknown = null
        if (text) {
          try {
            payload = JSON.parse(text)
          } catch {
            payload = text
          }
        }

        if (response.ok) return payload as T

        const serverMessage = extractServerMessage(payload)
        const retryAfterSeconds = getRetryAfterSeconds(response, payload, this.now())

        if (response.status === 429) {
          if (
            retryAfterSeconds !== null &&
            retryAfterSeconds > this.maxRetryAfterSeconds
          ) {
            throw new ApiError(
              rateLimitMessage(serverMessage, retryAfterSeconds),
              429,
              payload
            )
          }
          if (remainingAttempts > 0) {
            await this.wait(
              retryAfterSeconds === null
                ? this.backoffDelay(attempt)
                : retryAfterSeconds * 1_000
            )
            continue
          }
          const message =
            retryAfterSeconds !== null
              ? rateLimitMessage(serverMessage, retryAfterSeconds)
              : (serverMessage ?? 'Trop de requêtes. Réessayez dans quelques instants.')
          throw new ApiError(message, 429, payload)
        }

        if (RETRYABLE_STATUSES.has(response.status)) {
          const error = new ApiError(
            serverMessage ?? `La requête API a échoué (${response.status}).`,
            response.status,
            payload
          )
          lastError = error
          if (remainingAttempts > 0) {
            await this.wait(this.backoffDelay(attempt))
            continue
          }
          throw error
        }

        throw new ApiError(
          serverMessage ?? `La requête API a échoué (${response.status}).`,
          response.status,
          payload
        )
      } catch (error) {
        if (error instanceof ApiError) throw error
        lastError =
          error instanceof AttemptTimeoutError
            ? new ApiError(
                'Le serveur Codojo met trop de temps à répondre. Il est peut-être en cours de démarrage ; réessayez dans quelques instants.',
                0,
                error
              )
            : new ApiError(
                'Impossible de joindre Codojo. Vérifiez l’URL de l’API et votre connexion.',
                0,
                error
              )
        if (remainingAttempts > 0) {
          await this.wait(this.backoffDelay(attempt))
          continue
        }
        throw lastError
      }
    }

    throw lastError ?? new ApiError('La requête API a échoué.', 0)
  }

  private backoffDelay(attempt: number): number {
    return this.retryDelaysMs[Math.min(attempt, this.retryDelaysMs.length - 1)] ?? 0
  }

  private async attempt(url: string, init: RequestInit): Promise<AttemptResult> {
    const controller = new AbortController()
    let timeout: ReturnType<typeof setTimeout> | undefined
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort()
        reject(new AttemptTimeoutError())
      }, this.timeoutMs)
    })

    try {
      const result = await Promise.race([
        (async () => {
          const response = await this.fetchImpl(url, { ...init, signal: controller.signal })
          const text = await response.text()
          return { response, text }
        })(),
        timeoutPromise,
      ])
      return result
    } finally {
      if (timeout) clearTimeout(timeout)
    }
  }
}

class AttemptTimeoutError extends Error {}

function extractServerMessage(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null
  const record = payload as Record<string, unknown>
  if (typeof record.error === 'string' && record.error.trim()) return record.error
  if (typeof record.message === 'string' && record.message.trim()) return record.message
  return null
}

function getRetryAfterSeconds(
  response: Response,
  payload: unknown,
  nowMs: number
): number | null {
  const header = response.headers.get('Retry-After')
  if (header) {
    const trimmed = header.trim()
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return Math.max(0, Math.ceil(Number(trimmed)))
    }
    const dateMs = Date.parse(trimmed)
    if (!Number.isNaN(dateMs)) {
      return Math.max(0, Math.ceil((dateMs - nowMs) / 1_000))
    }
  }
  if (typeof payload === 'object' && payload !== null) {
    const value = (payload as { retryAfter?: unknown }).retryAfter
    if (typeof value === 'number' && Number.isFinite(value)) {
      return Math.max(0, Math.ceil(value))
    }
    if (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) {
      return Math.max(0, Math.ceil(Number(value)))
    }
  }
  return null
}

function rateLimitMessage(serverMessage: string | null, seconds: number): string {
  const prefix = serverMessage ?? 'Trop de requêtes.'
  return `${prefix} Réessayez dans ${formatDelay(seconds)}.`
}

function formatDelay(seconds: number): string {
  if (seconds >= 60) {
    const minutes = Math.ceil(seconds / 60)
    return `${minutes} minute${minutes > 1 ? 's' : ''}`
  }
  return `${Math.max(1, Math.ceil(seconds))} seconde${Math.ceil(seconds) > 1 ? 's' : ''}`
}
