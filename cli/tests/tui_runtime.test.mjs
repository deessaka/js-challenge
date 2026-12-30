import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import React from 'react'
import { render, renderToString, Text, useInput } from 'ink'

import { createTuiRenderOptions, runTui } from '../dist/tui_runtime.js'
import { App } from '../dist/ui/App.js'
import { ChallengeDetails } from '../dist/ui/ChallengeDetails.js'
import { ChallengeList } from '../dist/ui/ChallengeList.js'
import { CodeEditorView } from '../dist/ui/CodeEditorView.js'
import { HelpView } from '../dist/ui/HelpView.js'
import { Header } from '../dist/ui/Header.js'
import { LoginView } from '../dist/ui/LoginView.js'
import { TestView } from '../dist/ui/TestView.js'
import { createEditorFeedbackState, reduceEditorFeedback } from '../dist/ui/editor_feedback.js'

const exercise = {
  id: 'exercise-1',
  slug: 'hello-world',
  number: 1,
  title: 'Hello World',
  description: 'Retourner un message.',
  language: 'javascript',
  difficulty: 1,
  difficultyLabel: 'easy',
  category: 'bases',
  points: 10,
  status: 'published',
  starterCode: 'function hello() {}',
  hint: null,
  prerequisiteId: null,
  isUnlocked: true,
  isCompleted: false,
  progressStatus: 'available',
}

function createTerminalStreams({ columns = 100, rows = 30 } = {}) {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  const output = []
  const rawModeChanges = []

  stdin.isTTY = true
  stdin.ref = () => stdin
  stdin.unref = () => stdin
  stdin.setRawMode = (enabled) => {
    rawModeChanges.push(enabled)
  }
  stdout.isTTY = true
  stdout.columns = columns
  stdout.rows = rows
  stdout.on('data', (chunk) => output.push(chunk.toString()))

  return { stdin, stdout, output, rawModeChanges }
}

function InputProbe({ onInput }) {
  useInput(onInput)
  return React.createElement(Text, null, 'ready')
}

function EchoingEditor({ onTest }) {
  const [code, setCode] = React.useState('value')
  return React.createElement(CodeEditorView, {
    challenge: exercise,
    initialCode: code,
    onSaveCode: async (nextCode) => setCode(nextCode),
    onTestLocally: onTest,
    onSubmitSolution: () => {},
    onBack: () => {},
  })
}

test('TUI render options enable modern terminal features by default', () => {
  assert.deepEqual(createTuiRenderOptions(), {
    alternateScreen: true,
    kittyKeyboard: { mode: 'auto' },
    exitOnCtrlC: true,
  })
})

test('TUI render options can disable the alternate screen explicitly', () => {
  assert.equal(createTuiRenderOptions({ alternateScreen: false }).alternateScreen, false)
})

test('TUI lifecycle always unmounts after a normal exit', async () => {
  let unmounted = false
  const renderer = () => ({
    waitUntilExit: async () => {},
    unmount: () => {
      unmounted = true
    },
  })

  await runTui({}, {}, renderer)

  assert.equal(unmounted, true)
})

test('TUI lifecycle always unmounts when waiting for exit fails', async () => {
  let unmounted = false
  const failure = new Error('terminal failure')
  const renderer = () => ({
    waitUntilExit: async () => {
      throw failure
    },
    unmount: () => {
      unmounted = true
    },
  })

  await assert.rejects(() => runTui({}, {}, renderer), failure)
  assert.equal(unmounted, true)
})

test('Ink 7 preserves the key semantics used by the CLI', async () => {
  const terminal = createTerminalStreams()
  const events = []
  const instance = render(
    React.createElement(InputProbe, { onInput: (input, key) => events.push({ input, key }) }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  for (const input of ['\u001b[A', '\u001b[B', '\u001b', '\u007f', '\u001b[3~', '\u0003']) {
    terminal.stdin.write(input)
    await new Promise((resolve) => setTimeout(resolve, input === '\u001b' ? 60 : 0))
  }
  instance.unmount()
  await instance.waitUntilExit()

  assert.equal(events[0].key.upArrow, true)
  assert.equal(events[1].key.downArrow, true)
  assert.equal(events[2].key.escape, true)
  assert.equal(events[3].key.backspace, true)
  assert.equal(events[4].key.delete, true)
  assert.deepEqual({ input: events[5].input, ctrl: events[5].key.ctrl }, { input: 'c', ctrl: true })
})

test('Ctrl+C restores raw mode and the primary screen', async () => {
  const terminal = createTerminalStreams()
  const instance = render(React.createElement(InputProbe, { onInput: () => {} }), {
    ...createTuiRenderOptions(),
    stdin: terminal.stdin,
    stdout: terminal.stdout,
    interactive: true,
  })

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0003')
  await instance.waitUntilExit()

  assert.equal(terminal.rawModeChanges.includes(true), true)
  assert.equal(terminal.rawModeChanges.at(-1), false)
  assert.match(terminal.output.join(''), /\u001b\[\?1049h/)
  assert.match(terminal.output.join(''), /\u001b\[\?1049l/)
})

test('all five terminal views render with the Ink 7 runtime', () => {
  const views = [
    React.createElement(ChallengeList, {
      exercises: [exercise],
      selectedExerciseId: exercise.id,
      searchQuery: '',
      filterMode: 'all',
    }),
    React.createElement(ChallengeDetails, { challenge: exercise }),
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: exercise.starterCode,
      onSaveCode: async () => {},
      onTestLocally: () => {},
      onSubmitSolution: () => {},
      onBack: () => {},
    }),
    React.createElement(TestView, {
      exerciseTitle: exercise.title,
      isTesting: false,
      isDryRun: true,
      submission: null,
      error: null,
      executionTimeMs: null,
    }),
    React.createElement(HelpView),
  ]

  const output = views.map((view) => renderToString(view, { columns: 120 }))

  assert.equal(output.length, 5)
  assert.equal(
    output.every((frame) => frame.length > 0),
    true
  )
  assert.match(output[0], /1 affichés/)
  assert.match(output[1], /Hello World/)
  assert.match(output[2], /ÉDITEUR/)
  assert.match(output[3], /CONSOLE DE DÉBOGAGE/)
  assert.match(output[4], /AIDE DES VUES TERMINAL/)
  assert.match(output[4], /Ctrl\+S.*Sauvegarder/)
  assert.match(output[4], /Collage identifiable est désactivé/i)
  assert.doesNotMatch(output.join('\n'), /Watch Mode|éditeur externe/i)
})

test('the editor view delegates printable input to the headless engine', async () => {
  const terminal = createTerminalStreams()
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      onSaveCode: async () => {},
      onTestLocally: () => {},
      onSubmitSolution: () => {},
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('i')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('X')
  await instance.waitUntilRenderFlush()
  instance.unmount()
  await instance.waitUntilExit()

  assert.match(terminal.output.join(''), /Xvalue/)
})

test('the editor uses the native terminal cursor instead of inverse text', async () => {
  const terminal = createTerminalStreams()
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: '界value',
      onSaveCode: async () => {},
      onTestLocally: () => {},
      onSubmitSolution: () => {},
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  await instance.waitUntilRenderFlush()
  const output = terminal.output.join('')
  instance.unmount()
  await instance.waitUntilExit()

  assert.match(output, /\u001b\[\?25h/)
  assert.doesNotMatch(output, /\u001b\[7m/)
})

test('rapid resize selects compact and blocking layouts without changing the buffer', async () => {
  const terminal = createTerminalStreams()
  const selectedViews = []
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      onSaveCode: async () => {},
      onTestLocally: () => {},
      onSubmitSolution: () => {},
      onSelectView: (view) => selectedViews.push(view),
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: true,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('i')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('X')
  await instance.waitUntilRenderFlush()

  terminal.output.length = 0
  for (const [columns, rows] of [
    [79, 23],
    [72, 20],
    [70, 20],
  ]) {
    terminal.stdout.columns = columns
    terminal.stdout.rows = rows
    terminal.stdout.emit('resize')
  }
  await instance.waitUntilRenderFlush()
  assert.match(terminal.output.join(''), /💻 Hello World/)

  terminal.output.length = 0
  terminal.stdout.columns = 59
  terminal.stdout.rows = 15
  terminal.stdout.emit('resize')
  await instance.waitUntilRenderFlush()
  assert.match(terminal.output.join(''), /Terminal trop petit — 59×15/)
  assert.match(terminal.output.join(''), /60×16/)
  terminal.stdin.write('\u001b[49;5u')
  await instance.waitUntilRenderFlush()
  assert.deepEqual(selectedViews, ['catalog'])

  terminal.output.length = 0
  terminal.stdout.columns = 100
  terminal.stdout.rows = 30
  terminal.stdout.emit('resize')
  await new Promise((resolve) => setTimeout(resolve, 0))
  await instance.waitUntilRenderFlush()
  assert.match(terminal.output.join(''), /Xvalue/)

  terminal.stdin.write('\u0003')
  await instance.waitUntilExit()
})

test('the global header reduces its chrome below 80 by 24', async () => {
  const terminal = createTerminalStreams({ columns: 79, rows: 23 })
  const instance = render(
    React.createElement(Header, {
      user: null,
      challenges: [exercise],
      activeView: 'editor',
      environment: 'production',
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  const output = terminal.output.join('')
  instance.unmount()
  await instance.waitUntilExit()

  assert.match(output, /CODOJO/)
  assert.doesNotMatch(output, /Terminal Edition/)
  assert.doesNotMatch(output, /localhost|codojo\.ekodevs\.com/)
  assert.doesNotMatch(output, /Progression:/)
})

test('the header and login view expose profile labels without hosts', () => {
  const header = renderToString(
    React.createElement(Header, {
      user: null,
      challenges: [exercise],
      activeView: 'catalog',
      environment: 'development',
    }),
    { columns: 120 }
  )
  const login = renderToString(
    React.createElement(LoginView, {
      environment: 'production',
      browserOpened: true,
      onSubmit: async () => {},
      errorMessage: null,
    }),
    { columns: 120 }
  )

  assert.match(header, /DEVELOPMENT/)
  assert.doesNotMatch(header, /localhost|codojo\.ekodevs\.com/)
  assert.match(login, /Environnement : production/)
  assert.doesNotMatch(login, /localhost|codojo\.ekodevs\.com/)
})

test('the header renders server progress points and streak with a catalog fallback', () => {
  const user = { id: 'u1', username: 'ada' }
  const withProgress = renderToString(
    React.createElement(Header, {
      user,
      challenges: [exercise],
      progress: {
        total: 4,
        completed: 3,
        unlocked: 4,
        inProgress: 1,
        points: 42,
        currentStreak: 7,
      },
      activeView: 'catalog',
      environment: 'production',
    }),
    { columns: 120 }
  )
  const fallback = renderToString(
    React.createElement(Header, {
      user,
      challenges: [{ ...exercise, isCompleted: true }],
      activeView: 'catalog',
      environment: 'production',
    }),
    { columns: 120 }
  )

  assert.match(withProgress, /42 pts/)
  assert.match(withProgress, /Série : 7 j/)
  assert.match(withProgress, /3\/4/)
  assert.match(fallback, /10 pts/)
  assert.doesNotMatch(fallback, /Série/)
  assert.match(fallback, /1\/1/)
})

test('an accepted official submission refreshes server progress in the header', async () => {
  let submitted = false
  let detailCalls = 0
  const progressCalls = []
  const challenge = {
    ...exercise,
    starterCode: 'return 1',
    difficultyLabel: 'easy',
    progressStatus: 'available',
  }
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    const json = (status, payload) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(payload))
    }
    if (url.pathname === '/api/v1/me') {
      return json(200, {
        data: {
          id: 'u1',
          username: 'ada',
          email: 'ada@example.test',
          avatar: null,
          role: 'user',
          status: 'active',
          emailVerifiedAt: null,
        },
      })
    }
    if (url.pathname === '/api/v1/challenges') {
      return json(200, {
        data: [{ ...challenge, isCompleted: submitted }],
        meta: { total: 1, perPage: 50, currentPage: 1, lastPage: 1 },
      })
    }
    if (url.pathname === '/api/v1/challenges/hello-world') {
      detailCalls += 1
      return json(200, { data: { ...challenge, description: 'Retourner 1.' } })
    }
    if (url.pathname === '/api/v1/progress') {
      progressCalls.push(submitted)
      return json(200, {
        data: {
          total: 1,
          completed: submitted ? 1 : 0,
          unlocked: 1,
          inProgress: submitted ? 0 : 1,
          points: submitted ? 10 : 0,
          currentStreak: submitted ? 1 : 0,
        },
      })
    }
    if (url.pathname === '/api/v1/submissions' && request.method === 'POST') {
      for await (const _chunk of request) {
        // Drain the request body before replying.
      }
      submitted = true
      return json(201, {
        data: {
          id: 'sub-1',
          challengeId: 'exercise-1',
          status: 'passed',
          accepted: true,
          results: [{ description: 'Retourne 1', passed: true }],
          consoleLogs: [],
          language: 'javascript',
          client: 'terminal',
          clientVersion: 'test',
          startedAt: '2026-01-01T00:00:00.000Z',
          completedAt: '2026-01-01T00:00:00.100Z',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      })
    }
    return json(404, { error: 'Introuvable.' })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const tempHome = await mkdtemp(join(tmpdir(), 'codojo-app-progress-'))
  const previousConfigHome = process.env.XDG_CONFIG_HOME
  const previousStateHome = process.env.XDG_STATE_HOME
  process.env.XDG_CONFIG_HOME = join(tempHome, 'config')
  process.env.XDG_STATE_HOME = join(tempHome, 'state')
  await mkdir(join(tempHome, 'config', 'codojo', 'profiles'), { recursive: true })
  await writeFile(
    join(tempHome, 'config', 'codojo', 'profiles', 'development.json'),
    JSON.stringify({ apiBaseUrl: baseUrl, token: 'test-token' }),
    { mode: 0o600 }
  )

  const terminal = createTerminalStreams({ columns: 120, rows: 32 })
  const instance = render(
    React.createElement(App, {
      apiBaseUrl: baseUrl,
      environment: 'development',
      clientVersion: 'test',
      initialSlug: 'hello-world',
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      kittyKeyboard: { mode: 'disabled' },
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )
  const waitForOutput = async (pattern, timeoutMs = 3000) => {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      if (pattern.test(terminal.output.join(''))) {
        // Let Ink finish committing effects and subscribing input handlers.
        await instance.waitUntilRenderFlush()
        await new Promise((resolve) => setTimeout(resolve, 10))
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
      await instance.waitUntilRenderFlush()
    }
    throw new Error(`Sortie attendue introuvable : ${pattern}`)
  }

  try {
    await waitForOutput(/ÉDITEUR — Hello World/)
    await waitForOutput(/Série : 0 j/)
    assert.ok(progressCalls.length >= 1)
    assert.equal(progressCalls[0], false)

    terminal.stdin.write('\u0005')
    await waitForOutput(/VALIDÉ AVEC SUCCÈS/)
    const outputAtSuccess = terminal.output.join('').length
    await waitForOutput(/Série : 1 j/)
    await new Promise((resolve) => setTimeout(resolve, 30))
    await instance.waitUntilRenderFlush()

    const outputAfterSuccess = terminal.output.join('').slice(outputAtSuccess)
    assert.doesNotMatch(outputAfterSuccess, /ÉDITEUR — Hello World/)
    assert.equal(detailCalls, 1)
    assert.match(terminal.output.join(''), /10 pts/)
    assert.ok(progressCalls.length >= 2)
    assert.equal(progressCalls.at(-1), true)
  } finally {
    instance.unmount()
    await instance.waitUntilExit()
    await new Promise((resolve) => server.close(resolve))
    if (previousConfigHome === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previousConfigHome
    if (previousStateHome === undefined) delete process.env.XDG_STATE_HOME
    else process.env.XDG_STATE_HOME = previousStateHome
    await rm(tempHome, { recursive: true, force: true })
  }
})

test('challenge details hides the hint until requested and renders its states', () => {
  const challenge = { ...exercise, hint: 'Indice secret du serveur' }
  const renderDetails = (props = {}) =>
    renderToString(React.createElement(ChallengeDetails, { challenge, ...props }), {
      columns: 120,
    })

  const hidden = renderDetails()
  assert.doesNotMatch(hidden, /Indice secret du serveur/)
  assert.doesNotMatch(hidden, /Indice :/)
  assert.match(hidden, /\[h\] Indice/)

  const loading = renderDetails({ hintStatus: 'loading' })
  assert.match(loading, /Chargement de l’indice/)

  const available = renderDetails({
    hintStatus: 'available',
    hint: 'Pensez à la récursion.',
  })
  assert.match(available, /Indice : Pensez à la récursion\./)
  assert.doesNotMatch(available, /Indice secret du serveur/)

  const empty = renderDetails({ hintStatus: 'empty' })
  assert.match(empty, /Aucun indice disponible pour cet exercice\./)

  const error = renderDetails({ hintStatus: 'error', hintError: 'Réseau indisponible.' })
  assert.match(error, /Impossible de charger l’indice : Réseau indisponible\./)
})

test('the instructions view loads the hint lazily and reuses it while toggling', async () => {
  let detailCalls = 0
  const challenge = {
    ...exercise,
    starterCode: 'return 1',
    hint: null,
  }
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    const json = (status, payload) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(payload))
    }
    if (url.pathname === '/api/v1/me') {
      return json(200, {
        data: {
          id: 'u1',
          username: 'ada',
          email: 'ada@example.test',
          avatar: null,
          role: 'user',
          status: 'active',
          emailVerifiedAt: null,
        },
      })
    }
    if (url.pathname === '/api/v1/challenges') {
      return json(200, {
        data: [challenge],
        meta: { total: 1, perPage: 50, currentPage: 1, lastPage: 1 },
      })
    }
    if (url.pathname === '/api/v1/challenges/hello-world') {
      detailCalls += 1
      return json(200, {
        data: {
          ...challenge,
          description: 'Retourner 1.',
          hint: 'Pensez à la récursion.',
        },
      })
    }
    if (url.pathname === '/api/v1/progress') {
      return json(200, {
        data: {
          total: 1,
          completed: 0,
          unlocked: 1,
          inProgress: 1,
          points: 0,
          currentStreak: 0,
        },
      })
    }
    return json(404, { error: 'Introuvable.' })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const tempHome = await mkdtemp(join(tmpdir(), 'codojo-app-hint-'))
  const previousConfigHome = process.env.XDG_CONFIG_HOME
  const previousStateHome = process.env.XDG_STATE_HOME
  process.env.XDG_CONFIG_HOME = join(tempHome, 'config')
  process.env.XDG_STATE_HOME = join(tempHome, 'state')
  await mkdir(join(tempHome, 'config', 'codojo', 'profiles'), { recursive: true })
  await writeFile(
    join(tempHome, 'config', 'codojo', 'profiles', 'development.json'),
    JSON.stringify({ apiBaseUrl: baseUrl, token: 'test-token' }),
    { mode: 0o600 }
  )

  const terminal = createTerminalStreams({ columns: 120, rows: 34 })
  const instance = render(
    React.createElement(App, {
      apiBaseUrl: baseUrl,
      environment: 'development',
      clientVersion: 'test',
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      kittyKeyboard: { mode: 'disabled' },
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )
  const waitForOutput = async (pattern, timeoutMs = 3000) => {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      if (pattern.test(terminal.output.join(''))) {
        // Let Ink finish committing effects and subscribing input handlers.
        await instance.waitUntilRenderFlush()
        await new Promise((resolve) => setTimeout(resolve, 10))
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
      await instance.waitUntilRenderFlush()
    }
    throw new Error(`Sortie attendue introuvable : ${pattern}`)
  }

  try {
    await waitForOutput(/Hello World/)
    terminal.stdin.write('\r')
    await waitForOutput(/ÉNONCÉ DE L’EXERCICE/)
    assert.doesNotMatch(terminal.output.join(''), /Pensez à la récursion\./)
    await new Promise((resolve) => setTimeout(resolve, 30))
    await instance.waitUntilRenderFlush()
    const detailCallsBeforeHint = detailCalls

    terminal.stdin.write('h')
    await waitForOutput(/Pensez à la récursion\./)
    assert.equal(detailCalls, detailCallsBeforeHint + 1)

    terminal.stdin.write('h')
    await instance.waitUntilRenderFlush()
    terminal.stdin.write('h')
    await new Promise((resolve) => setTimeout(resolve, 30))
    await instance.waitUntilRenderFlush()
    assert.equal(detailCalls, detailCallsBeforeHint + 1)
  } finally {
    instance.unmount()
    await instance.waitUntilExit()
    await new Promise((resolve) => server.close(resolve))
    if (previousConfigHome === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previousConfigHome
    if (previousStateHome === undefined) delete process.env.XDG_STATE_HOME
    else process.env.XDG_STATE_HOME = previousStateHome
    await rm(tempHome, { recursive: true, force: true })
  }
})

test('the editor refuses bracketed paste without changing the document', async () => {
  const terminal = createTerminalStreams()
  const saved = []
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      onSaveCode: async (code) => saved.push(code),
      onTestLocally: () => {},
      onSubmitSolution: () => {},
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('i')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u001b[200~PASTED\nTEXT\u001b[201~')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('X')
  await instance.waitUntilRenderFlush()
  instance.unmount()
  await instance.waitUntilExit()

  assert.match(terminal.output.join(''), /Collage désactivé/)
  assert.match(terminal.output.join(''), /Xvalue/)
  assert.deepEqual(saved, [])
})

test('Ctrl+S forces a save without testing or submitting', async () => {
  const terminal = createTerminalStreams()
  const saved = []
  const tested = []
  const submitted = []
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      onSaveCode: async (code) => saved.push(code),
      onTestLocally: (code) => tested.push(code),
      onSubmitSolution: (code) => submitted.push(code),
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0013')
  await instance.waitUntilRenderFlush()
  instance.unmount()
  await instance.waitUntilExit()

  assert.deepEqual(saved, ['value'])
  assert.deepEqual(tested, [])
  assert.deepEqual(submitted, [])
})

test('Ctrl+E saves durably before submitting officially', async () => {
  const terminal = createTerminalStreams()
  const actions = []
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      onSaveCode: async (code) => actions.push(`save:${code}`),
      onTestLocally: () => {},
      onSubmitSolution: async (code) => actions.push(`submit:${code}`),
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0005')
  await new Promise((resolve) => setTimeout(resolve, 0))
  await instance.waitUntilRenderFlush()

  assert.deepEqual(actions, ['save:value', 'submit:value'])

  instance.unmount()
  await instance.waitUntilExit()
})

test('Ctrl+E blocks official submission when the durable save fails', async () => {
  const terminal = createTerminalStreams()
  const submitted = []
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'buffer in memory',
      onSaveCode: async () => {
        throw new Error('ENOSPC')
      },
      onTestLocally: () => {},
      onSubmitSolution: async (code) => submitted.push(code),
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0005')
  await new Promise((resolve) => setTimeout(resolve, 0))
  await instance.waitUntilRenderFlush()

  assert.deepEqual(submitted, [])
  assert.match(terminal.output.join(''), /Erreur d’écriture.*Ctrl\+S pour réessayer/)

  instance.unmount()
  await instance.waitUntilExit()
})

test('global view shortcuts switch views without inserting editor text', async () => {
  const terminal = createTerminalStreams()
  const selectedViews = []
  const tested = []
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      onSaveCode: async () => {},
      onTestLocally: (code) => tested.push(code),
      onSubmitSolution: async () => {},
      onSelectView: (view) => selectedViews.push(view),
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('i')
  await instance.waitUntilRenderFlush()
  for (const codepoint of [49, 50, 51, 52]) {
    terminal.stdin.write(`\u001b[${codepoint};5u`)
    await instance.waitUntilRenderFlush()
  }
  terminal.stdin.write('?')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('X')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0014')
  await new Promise((resolve) => setTimeout(resolve, 0))
  await instance.waitUntilRenderFlush()

  assert.deepEqual(selectedViews, ['catalog', 'instructions', 'editor', 'tests', 'help'])
  assert.equal(tested.at(-1), 'Xvalue')

  instance.unmount()
  await instance.waitUntilExit()
})

test('Ctrl+Q exits cleanly while the editor owns keyboard input', async () => {
  const terminal = createTerminalStreams()
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      onSaveCode: async () => {},
      onTestLocally: () => {},
      onSubmitSolution: () => {},
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0011')
  await instance.waitUntilExit()

  assert.equal(terminal.rawModeChanges.at(-1), false)
})

test('the editor renders compact dry-run feedback without replacing the editor', () => {
  let feedback = reduceEditorFeedback(createEditorFeedbackState(), {
    type: 'dry-run-succeeded',
    submission: {
      status: 'failed',
      accepted: false,
      results: [{ description: 'expected result', passed: false, error: 'Expected 2' }],
      consoleLogs: ['debug value'],
    },
    durationMs: 18,
  })
  const output = renderToString(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      feedback,
      onSaveCode: async () => {},
      onTestLocally: () => {},
      onSubmitSolution: async () => {},
      onBack: () => {},
      visibleLinesCount: 2,
    }),
    { columns: 100 }
  )

  assert.match(output, /ÉDITEUR/)
  assert.match(output, /Erreur d'exécution.*18 ms/)
  assert.match(output, /Logs : 1.*debug value/)
  assert.match(output, /Erreur : Expected 2/)
})

test('the Tests view keeps complete assertions and logs for a dry-run', () => {
  const output = renderToString(
    React.createElement(TestView, {
      exerciseTitle: exercise.title,
      isTesting: false,
      isDryRun: true,
      submission: {
        status: 'failed',
        accepted: false,
        results: [
          { description: 'returns one', passed: true },
          { description: 'returns two', passed: false, error: 'Expected 2, received 1' },
        ],
        consoleLogs: ['current value: 1'],
      },
      error: null,
      executionTimeMs: 21,
    }),
    { columns: 120 }
  )

  assert.match(output, /current value: 1/)
  assert.match(output, /returns one/)
  assert.match(output, /returns two/)
  assert.match(output, /Expected 2, received 1/)
})

test('the Tests view announces the next unlocked exercise after an official pass', () => {
  const output = renderToString(
    React.createElement(TestView, {
      exerciseTitle: exercise.title,
      isTesting: false,
      isDryRun: false,
      submission: {
        status: 'passed',
        accepted: true,
        results: [
          { description: 'valeurs invalides', passed: true },
          { description: 'cas généré 1', passed: true },
          { description: 'cas généré 2', passed: true },
        ],
        consoleLogs: [],
      },
      error: null,
      executionTimeMs: 12,
      nextExercise: { ...exercise, id: 'exercise-2', number: 2, title: 'Somme de deux nombres' },
    }),
    { columns: 120 }
  )

  assert.match(output, /VALIDÉ AVEC SUCCÈS/)
  assert.match(output, /Exercice suivant débloqué : 2\. Somme de deux nombres/)
  assert.match(output, /Exercice suivant/)
  // The green per-assertion pass list has no place on the success screen.
  assert.doesNotMatch(output, /PASS/)
  assert.doesNotMatch(output, /cas généré 1/)
})

test('the Tests view celebrates finishing every available exercise', () => {
  const output = renderToString(
    React.createElement(TestView, {
      exerciseTitle: exercise.title,
      isTesting: false,
      isDryRun: false,
      submission: {
        status: 'passed',
        accepted: true,
        results: [{ description: 'returns the greeting', passed: true }],
        consoleLogs: [],
      },
      error: null,
      executionTimeMs: 12,
      nextExercise: null,
      allExercisesCompleted: true,
    }),
    { columns: 120 }
  )

  assert.match(output, /terminé tous les exercices disponibles/)
})

test('a disk error shows an actionable state and still allows a dry-run', async () => {
  const terminal = createTerminalStreams()
  const tested = []
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'buffer in memory',
      onSaveCode: async () => {
        throw new Error('ENOSPC')
      },
      onTestLocally: (code) => tested.push(code),
      onSubmitSolution: () => {},
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0014')
  await instance.waitUntilRenderFlush()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await instance.waitUntilRenderFlush()

  assert.deepEqual(tested, ['buffer in memory'])
  assert.match(terminal.output.join(''), /Erreur d’écriture/)
  assert.match(terminal.output.join(''), /Ctrl\+S pour réessayer/)

  instance.unmount()
  await instance.waitUntilExit()
})

test('an older save result cannot mark a newer pending edit as saved', async () => {
  const terminal = createTerminalStreams()
  const pendingSaves = []
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      onSaveCode: (code) =>
        new Promise((resolve) => {
          pendingSaves.push({ code, resolve })
        }),
      onTestLocally: () => {},
      onSubmitSolution: () => {},
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('i')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('X')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0013')
  await new Promise((resolve) => setTimeout(resolve, 0))
  await instance.waitUntilRenderFlush()
  assert.match(pendingSaves[0]?.code ?? '', /Xvalue$/)

  terminal.stdin.write('Y')
  await instance.waitUntilRenderFlush()
  assert.match(terminal.output.join(''), /Écriture/)
  terminal.output.length = 0
  pendingSaves[0].resolve()
  await instance.waitUntilRenderFlush()
  assert.doesNotMatch(terminal.output.join(''), /Enregistré/)

  terminal.stdin.write('\u0013')
  await new Promise((resolve) => setTimeout(resolve, 0))
  await instance.waitUntilRenderFlush()
  pendingSaves[1].resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await instance.waitUntilRenderFlush()
  assert.match(terminal.output.join(''), /Enregistré/)

  instance.unmount()
  await instance.waitUntilExit()
})

test('the editor accepts common AltGr characters through the Ink input seam', async () => {
  const terminal = createTerminalStreams()
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: '',
      onSaveCode: async () => {},
      onTestLocally: () => {},
      onSubmitSolution: () => {},
      onBack: () => {},
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('i')
  await instance.waitUntilRenderFlush()
  for (const input of ['{', '}', '[', ']', '=', '@', '|']) {
    terminal.stdin.write(input)
    await instance.waitUntilRenderFlush()
  }
  instance.unmount()
  await instance.waitUntilExit()

  assert.match(terminal.output.join(''), /\{\}\[\]=@\|/)
})

test('the editor exposes replacement, prefix cancellation and redo through Ink', async () => {
  const terminal = createTerminalStreams()
  let backCount = 0
  const saved = []
  const instance = render(
    React.createElement(CodeEditorView, {
      challenge: exercise,
      initialCode: 'value',
      onSaveCode: async (code) => {
        saved.push(code)
      },
      onTestLocally: () => {},
      onSubmitSolution: () => {},
      onBack: () => {
        backCount += 1
      },
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  terminal.stdin.write('r')
  await instance.waitUntilRenderFlush()
  assert.match(terminal.output.join(''), /REMPLACEMENT/)

  terminal.stdin.write('X')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('u')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0012')
  await instance.waitUntilRenderFlush()
  await new Promise((resolve) => setTimeout(resolve, 350))
  assert.equal(saved.at(-1), 'Xalue')

  terminal.stdin.write('d')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u001b')
  await new Promise((resolve) => setTimeout(resolve, 60))
  await instance.waitUntilRenderFlush()
  assert.equal(backCount, 0)

  instance.unmount()
  await instance.waitUntilExit()
})

test('an echoed autosave preserves the editor undo history', async () => {
  const terminal = createTerminalStreams()
  const tested = []
  const instance = render(
    React.createElement(EchoingEditor, {
      onTest: (code) => tested.push(code),
    }),
    {
      ...createTuiRenderOptions({ alternateScreen: false }),
      stdin: terminal.stdin,
      stdout: terminal.stdout,
      interactive: true,
      exitOnCtrlC: false,
    }
  )

  await instance.waitUntilRenderFlush()
  for (const input of ['i', 'X', '\u001b']) {
    terminal.stdin.write(input)
    await new Promise((resolve) => setTimeout(resolve, input === '\u001b' ? 60 : 0))
    await instance.waitUntilRenderFlush()
  }
  await new Promise((resolve) => setTimeout(resolve, 350))
  await instance.waitUntilRenderFlush()

  terminal.stdin.write('u')
  await instance.waitUntilRenderFlush()
  terminal.stdin.write('\u0014')
  await instance.waitUntilRenderFlush()
  assert.equal(tested.at(-1), 'value')

  instance.unmount()
  await instance.waitUntilExit()
})
