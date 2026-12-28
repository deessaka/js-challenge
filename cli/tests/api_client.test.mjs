import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClient, ApiError } from '../dist/api_client.js'

test('listAllChallenges follows every API page', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => {
    globalThis.fetch = originalFetch
  })
  const requestedPages = []
  globalThis.fetch = async (url) => {
    const page = Number(new URL(url).searchParams.get('page'))
    requestedPages.push(page)
    return new Response(
      JSON.stringify({
        data: [{ id: String(page), number: page }],
        meta: { total: 3, perPage: 1, currentPage: page, lastPage: 3 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }

  const client = new ApiClient('https://example.test', () => 'token')
  const result = await client.listAllChallenges()

  assert.deepEqual(requestedPages, [1, 2, 3])
  assert.deepEqual(
    result.data.map((challenge) => challenge.id),
    ['1', '2', '3']
  )
})

test('API errors preserve stable server messages', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => {
    globalThis.fetch = originalFetch
  })
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    return new Response(
      JSON.stringify({ code: 'CHALLENGE_LOCKED', error: 'Ce challenge est encore verrouillé.' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    )
  }

  const waits = []
  const client = new ApiClient('https://example.test', () => 'token', 'test', {
    wait: async (ms) => waits.push(ms),
  })
  await assert.rejects(
    () => client.createSubmission({ challengeId: '2', code: 'return 2', idempotencyKey: 'key' }),
    (error) =>
      error instanceof ApiError &&
      error.status === 403 &&
      error.message === 'Ce challenge est encore verrouillé.'
  )
  assert.equal(calls, 1)
  assert.deepEqual(waits, [])
})

test('safe GET requests retry transient server failures with bounded backoff', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => {
    globalThis.fetch = originalFetch
  })
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    if (calls < 3) {
      return new Response(JSON.stringify({ error: 'Service indisponible.' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ data: { id: '1', username: 'ada' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const waits = []
  const client = new ApiClient('https://example.test', () => 'token', 'test', {
    wait: async (ms) => waits.push(ms),
  })

  const me = await client.getMe()

  assert.equal(me.username, 'ada')
  assert.equal(calls, 3)
  assert.deepEqual(waits, [500, 1000])
})

test('network timeouts are retried and fail with an actionable message', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => {
    globalThis.fetch = originalFetch
  })
  let calls = 0
  globalThis.fetch = () => {
    calls += 1
    return new Promise(() => {})
  }
  const waits = []
  const client = new ApiClient('https://example.test', () => 'token', 'test', {
    timeoutMs: 10,
    maxAttempts: 2,
    wait: async (ms) => waits.push(ms),
  })

  await assert.rejects(
    () => client.getMe(),
    (error) =>
      error instanceof ApiError &&
      error.status === 0 &&
      /trop de temps|démarrage/.test(error.message)
  )
  assert.equal(calls, 2)
  assert.deepEqual(waits, [500])
})

test('429 respects a short Retry-After before retrying', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => {
    globalThis.fetch = originalFetch
  })
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    if (calls === 1) {
      return new Response(JSON.stringify({ error: 'Trop de requêtes.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '2' },
      })
    }
    return new Response(JSON.stringify({ data: { id: '1', username: 'ada' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const waits = []
  const client = new ApiClient('https://example.test', () => 'token', 'test', {
    wait: async (ms) => waits.push(ms),
  })

  const me = await client.getMe()

  assert.equal(me.id, '1')
  assert.equal(calls, 2)
  assert.deepEqual(waits, [2000])
})

test('429 fails immediately when Retry-After exceeds the wait cap', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => {
    globalThis.fetch = originalFetch
  })
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    return new Response(JSON.stringify({ error: 'Trop de requêtes.', retryAfter: 60 }), {
      status: 429,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const waits = []
  const client = new ApiClient('https://example.test', () => 'token', 'test', {
    wait: async (ms) => waits.push(ms),
  })

  await assert.rejects(
    () => client.getMe(),
    (error) =>
      error instanceof ApiError &&
      error.status === 429 &&
      /Trop de requêtes.*1 minute/.test(error.message)
  )
  assert.equal(calls, 1)
  assert.deepEqual(waits, [])
})

test('submissions with an idempotency key are retried while unsafe requests are not', async (context) => {
  const originalFetch = globalThis.fetch
  context.after(() => {
    globalThis.fetch = originalFetch
  })
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    if (calls === 1) {
      return new Response(JSON.stringify({ error: 'Réessayez.' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(
      JSON.stringify({
        data: {
          id: 'sub-1',
          challengeId: '1',
          status: 'passed',
          accepted: true,
          results: [],
          consoleLogs: [],
          language: 'javascript',
          client: 'terminal',
          startedAt: null,
          completedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          clientVersion: 'test',
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  }
  const waits = []
  const client = new ApiClient('https://example.test', () => 'token', 'test', {
    wait: async (ms) => waits.push(ms),
  })

  const submission = await client.createSubmission({
    challengeId: '1',
    code: 'return 1',
    idempotencyKey: 'submission-key',
  })

  assert.equal(submission.accepted, true)
  assert.equal(calls, 2)
  assert.deepEqual(waits, [500])
})
