import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Box, useApp, Text } from 'ink'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

import { ApiClient } from '../api_client.js'
import { ConfigStore } from '../config_store.js'
import { openBrowser } from '../browser.js'
import { DEFAULT_PRODUCTION_API_URL, type EnvironmentName } from '../environment.js'
import { EditorPersistence } from '../editor_persistence.js'
import type { Challenge, ProgressSummary, Submission, User } from '../types.js'
import { Header } from './Header.js'
import { ChallengeList } from './ChallengeList.js'
import { ChallengeDetails, type HintStatus } from './ChallengeDetails.js'
import { CodeEditorView } from './CodeEditorView.js'
import { TestView } from './TestView.js'
import { HelpView } from './HelpView.js'
import { LoginView } from './LoginView.js'
import { COLORS, inferStarterCode } from './theme.js'
import {
  createTerminalViewState,
  getNextExercise,
  getSelectedExercise,
  reduceTerminalViewState,
  type TerminalViewEvent,
} from './terminal_view_state.js'
import { LatestExerciseCodeRequest } from './exercise_code_request.js'
import { LatestDryRun, createEditorFeedbackState, reduceEditorFeedback } from './editor_feedback.js'
import { shortcutKeys } from './shortcut_catalog.js'
import { useTerminalInput } from './use_terminal_input.js'
import type { UpdateInfo } from '../update_service.js'

interface AppProps {
  apiBaseUrl?: string
  environment?: EnvironmentName
  clientVersion?: string
  initialSlug?: string
  updateInfo?: UpdateInfo | null
}

interface EditorSession {
  exerciseId: string
  code: string

  persistence: EditorPersistence
}

type HintLoadState =
  | { status: 'loading' }
  | { status: 'available'; hint: string }
  | { status: 'empty' }
  | { status: 'error'; message: string }

export const App: React.FC<AppProps> = ({
  apiBaseUrl = DEFAULT_PRODUCTION_API_URL,
  environment = 'production',
  clientVersion = 'unknown',
  initialSlug,
  updateInfo,
}) => {
  const { exit } = useApp()
  const [store] = useState(() => new ConfigStore(process.env, undefined, environment))
  const [api, setApi] = useState(
    () => new ApiClient(apiBaseUrl, () => store.read().then((c) => c.token), clientVersion)
  )

  const [user, setUser] = useState<User | null>(null)
  const [challenges, setChallenges] = useState<Challenge[]>([])
  const [progressSummary, setProgressSummary] = useState<ProgressSummary | null>(null)
  const [hintByExercise, setHintByExercise] = useState<Record<string, HintLoadState>>({})
  const [terminalState, setTerminalState] = useState(() => createTerminalViewState())

  const [isAuthenticating, setIsAuthenticating] = useState(false)
  const [loginError, setLoginError] = useState<string | null>(null)
  const [browserOpened, setBrowserOpened] = useState(false)

  const [editorCode, setEditorCode] = useState('')
  const [loadedExerciseId, setLoadedExerciseId] = useState<string | null>(null)
  const [editorLoadError, setEditorLoadError] = useState<string | null>(null)
  const [isTesting, setIsTesting] = useState(false)
  const [isDryRun, setIsDryRun] = useState(true)
  const [submission, setSubmission] = useState<Submission | null>(null)
  const [testError, setTestError] = useState<string | null>(null)
  const [executionTimeMs, setExecutionTimeMs] = useState<number | null>(null)
  const [editorFeedback, setEditorFeedback] = useState(() => createEditorFeedbackState())

  const exerciseCodeRequestRef = useRef(new LatestExerciseCodeRequest())
  const persistenceByExerciseRef = useRef(new Map<string, EditorPersistence>())
  const latestDryRunRef = useRef(new LatestDryRun())

  const dispatchTerminalEvent = useCallback(
    (event: TerminalViewEvent) => {
      setTerminalState((state) => reduceTerminalViewState(state, event, challenges))
    },
    [challenges]
  )

  const replaceChallenges = useCallback((nextChallenges: Challenge[]) => {
    setChallenges(nextChallenges)
    setTerminalState((state) =>
      reduceTerminalViewState(state, { type: 'catalog-updated' }, nextChallenges)
    )
  }, [])

  // Load Initial Data
  const loadData = useCallback(async () => {
    try {
      const config = await store.read()
      if (!config.token) {
        setIsAuthenticating(true)
        return
      }

      const client = new ApiClient(apiBaseUrl, () => Promise.resolve(config.token), clientVersion)
      setApi(client)

      const me = await client.getMe()
      setUser(me)

      const [res, progress] = await Promise.all([
        client.listAllChallenges(),
        client.getProgress().catch(() => null),
      ])
      replaceChallenges(res.data)
      setProgressSummary(progress)
      setIsAuthenticating(false)
    } catch (err) {
      setIsAuthenticating(true)
      setLoginError(err instanceof Error ? err.message : 'Erreur d’authentification')
    }
  }, [apiBaseUrl, clientVersion, replaceChallenges, store])

  useEffect(() => {
    loadData()
  }, [loadData])

  useEffect(() => {
    if (!isAuthenticating) return
    setBrowserOpened(openBrowser(`${apiBaseUrl}/profile#api-token`))
  }, [apiBaseUrl, isAuthenticating])

  const appliedInitialSlugRef = useRef<string | null>(null)
  useEffect(() => {
    if (!initialSlug || appliedInitialSlugRef.current === initialSlug || challenges.length === 0) {
      return
    }
    const challenge = challenges.find((c) => c.slug === initialSlug)
    if (!challenge) return
    appliedInitialSlugRef.current = initialSlug
    dispatchTerminalEvent({ type: 'select-exercise', exerciseId: challenge.id })
    dispatchTerminalEvent({ type: 'select-view', view: 'editor' })
  }, [initialSlug, challenges, dispatchTerminalEvent])

  const currentChallenge = getSelectedExercise(terminalState, challenges)

  useEffect(() => {
    if (!terminalState.hintVisible || !currentChallenge) return
    const exerciseId = currentChallenge.id
    if (hintByExercise[exerciseId]) return

    setHintByExercise((previous) =>
      previous[exerciseId] ? previous : { ...previous, [exerciseId]: { status: 'loading' } }
    )
    void api
      .getChallenge(currentChallenge.slug)
      .then((detail) => {
        const hint = detail.hint?.trim() ?? ''
        setHintByExercise((previous) => ({
          ...previous,
          [exerciseId]: hint ? { status: 'available', hint } : { status: 'empty' },
        }))
      })
      .catch((error) => {
        setHintByExercise((previous) => ({
          ...previous,
          [exerciseId]: {
            status: 'error',
            message: error instanceof Error ? error.message : String(error),
          },
        }))
      })
  }, [api, currentChallenge, hintByExercise, terminalState.hintVisible])

  const currentHint = currentChallenge ? hintByExercise[currentChallenge.id] : undefined
  const hintStatus: HintStatus = !terminalState.hintVisible
    ? 'hidden'
    : !currentHint || currentHint.status === 'loading'
      ? 'loading'
      : currentHint.status
  const hintText = currentHint?.status === 'available' ? currentHint.hint : null
  const hintError = currentHint?.status === 'error' ? currentHint.message : null

  const officialValidationPassed =
    !isDryRun && submission?.status === 'passed' && submission.accepted === true
  const nextChallenge = officialValidationPassed
    ? getNextExercise(challenges, currentChallenge?.id ?? null)
    : null

  // Prepare challenge code from local file or infer starter code
  const prepareChallengeFile = useCallback(
    async (challenge: Challenge): Promise<EditorSession> => {
      const fullChallenge = await api.getChallenge(challenge.slug)
      const starter = inferStarterCode(fullChallenge)
      const persistence = new EditorPersistence({
        slug: challenge.slug,
        apiBaseUrl,
        legacyWorkspacePath: process.cwd(),
        legacyExerciseId: challenge.id,
      })
      persistenceByExerciseRef.current.set(challenge.id, persistence)
      const opened = await persistence.open(starter)
      const isPlaceholder =
        opened.code.trim() === "console.log('Hello');" ||
        opened.code.trim() === "console.log('Hello')"

      if (isPlaceholder) {
        await persistence.save(starter)
        return { exerciseId: challenge.id, code: starter, persistence }
      }

      return {
        exerciseId: challenge.id,
        code: opened.code,
        persistence,
      }
    },
    [api]
  )

  // Sync editor code whenever the selected exercise changes, not when the catalog refreshes.
  const currentChallengeId = currentChallenge?.id ?? null
  const currentChallengeSlug = currentChallenge?.slug ?? null
  const currentChallengeRef = useRef(currentChallenge)
  currentChallengeRef.current = currentChallenge
  useEffect(() => {
    if (currentChallengeId && currentChallengeSlug) {
      const challenge = currentChallengeRef.current
      if (!challenge) return
      latestDryRunRef.current.invalidate()
      setEditorFeedback(createEditorFeedbackState())
      setEditorCode('')
      setLoadedExerciseId(null)
      setEditorLoadError(null)
      void exerciseCodeRequestRef.current.load(
        challenge,
        prepareChallengeFile,
        (session) => {
          setEditorCode(session.code)
          setLoadedExerciseId(session.exerciseId)
        },
        (error) => {
          setEditorLoadError(error instanceof Error ? error.message : String(error))
        }
      )
    } else {
      latestDryRunRef.current.invalidate()
      setEditorFeedback(createEditorFeedbackState())
      exerciseCodeRequestRef.current.cancel()
      setEditorCode('')
      setLoadedExerciseId(null)
      setEditorLoadError(null)
    }
  }, [currentChallengeId, currentChallengeSlug, prepareChallengeFile])

  const editorIsReady = currentChallenge !== null && loadedExerciseId === currentChallenge.id

  // Save Code Handler
  const handleSaveCode = useCallback(
    async (newCode: string) => {
      if (!currentChallenge) return
      setEditorCode(newCode)
      const persistence =
        persistenceByExerciseRef.current.get(currentChallenge.id) ??
        (await prepareChallengeFile(currentChallenge)).persistence
      await persistence.save(newCode)
    },
    [currentChallenge, prepareChallengeFile]
  )

  const handleEditorCodeChange = useCallback((newCode: string) => {
    setEditorCode(newCode)
    setIsTesting(false)
    latestDryRunRef.current.invalidate()
    setEditorFeedback((state) => reduceEditorFeedback(state, { type: 'buffer-changed' }))
  }, [])

  // Run Test Locally (Dry-run)
  const runTestLocally = useCallback(
    async (challenge: Challenge, codeOverride?: string) => {
      const needsSession =
        !persistenceByExerciseRef.current.has(challenge.id) ||
        (codeOverride === undefined && loadedExerciseId !== challenge.id)
      const session = needsSession ? await prepareChallengeFile(challenge) : null
      const codeToRun =
        codeOverride ?? (loadedExerciseId === challenge.id ? editorCode : (session?.code ?? ''))

      setIsTesting(true)
      setIsDryRun(true)
      setTestError(null)
      setSubmission(null)
      setEditorFeedback((state) => reduceEditorFeedback(state, { type: 'dry-run-started' }))

      let applied = false
      try {
        const outcome = await latestDryRunRef.current.run(() =>
          api.createSubmission({
            challengeId: challenge.id,
            code: codeToRun,
            dryRun: true,
          })
        )
        if (!outcome) return
        applied = true
        setExecutionTimeMs(outcome.durationMs)
        setSubmission(outcome.submission)
        setEditorFeedback((state) =>
          reduceEditorFeedback(state, {
            type: 'dry-run-succeeded',
            submission: outcome.submission,
            durationMs: outcome.durationMs,
          })
        )
      } catch (err) {
        applied = true
        const message = err instanceof Error ? err.message : String(err)
        setTestError(message)
        setEditorFeedback((state) =>
          reduceEditorFeedback(state, { type: 'dry-run-failed', error: message })
        )
      } finally {
        if (applied) setIsTesting(false)
      }
    },
    [api, editorCode, loadedExerciseId, prepareChallengeFile]
  )

  // Submit Solution Officially
  const submitSolution = useCallback(
    async (challenge: Challenge, codeOverride?: string, isDurablySaved = false) => {
      const needsSession =
        !persistenceByExerciseRef.current.has(challenge.id) ||
        (codeOverride === undefined && loadedExerciseId !== challenge.id)
      const session = needsSession ? await prepareChallengeFile(challenge) : null
      const codeToRun =
        codeOverride ?? (loadedExerciseId === challenge.id ? editorCode : (session?.code ?? ''))
      const persistence = persistenceByExerciseRef.current.get(challenge.id) ?? session?.persistence

      if (!isDurablySaved) {
        try {
          if (!persistence) throw new Error('Stockage durable indisponible.')
          await persistence.save(codeToRun)
        } catch (err) {
          const message =
            `Soumission bloquée : la sauvegarde durable a échoué. ` +
            `${err instanceof Error ? err.message : String(err)} Réessayez avec ${shortcutKeys('editor-save')}.`
          setIsDryRun(false)
          setSubmission(null)
          setTestError(message)
          dispatchTerminalEvent({ type: 'select-view', view: 'tests' })
          return
        }
      }

      setIsTesting(true)
      setIsDryRun(false)
      setTestError(null)
      setSubmission(null)
      dispatchTerminalEvent({ type: 'select-view', view: 'tests' })

      const start = Date.now()
      try {
        const sub = await api.createSubmission({
          challengeId: challenge.id,
          code: codeToRun,
          idempotencyKey: randomUUID(),
          dryRun: false,
        })
        setExecutionTimeMs(Date.now() - start)
        setSubmission(sub)

        if (sub.accepted) {
          const [me, res, progress] = await Promise.all([
            api.getMe().catch(() => null),
            api.listAllChallenges().catch(() => null),
            api.getProgress().catch(() => null),
          ])
          if (me) setUser(me)
          if (res) replaceChallenges(res.data)
          if (progress) setProgressSummary(progress)
        }
      } catch (err) {
        setTestError(err instanceof Error ? err.message : String(err))
      } finally {
        setIsTesting(false)
      }
    },
    [
      api,
      dispatchTerminalEvent,
      editorCode,
      loadedExerciseId,
      prepareChallengeFile,
      replaceChallenges,
    ]
  )

  useTerminalInput({
    state: terminalState,
    isAuthenticating,
    editorOwnsInput: editorIsReady,
    canAdvanceToNextExercise: officialValidationPassed && nextChallenge !== null,
    dispatch: dispatchTerminalEvent,
    exit,
  })

  // Handle Login submission
  const handleLogin = async (token: string) => {
    await store.save({ apiBaseUrl, token })
    await loadData()
  }

  if (isAuthenticating) {
    return (
      <Box justifyContent="center" alignItems="center" paddingY={2}>
        <LoginView
          environment={environment}
          browserOpened={browserOpened}
          onSubmit={handleLogin}
          errorMessage={loginError}
        />
      </Box>
    )
  }

  return (
    <Box flexDirection="column" paddingX={1} paddingY={0}>
      <Header
        user={user}
        challenges={challenges}
        progress={progressSummary}
        activeView={terminalState.activeView}
        environment={environment}
        updateInfo={updateInfo}
      />

      {terminalState.activeView === 'catalog' && (
        <ChallengeList
          exercises={challenges}
          selectedExerciseId={terminalState.selectedExerciseId}
          searchQuery={terminalState.searchQuery}
          filterMode={terminalState.filterMode}
        />
      )}

      {terminalState.activeView === 'instructions' && (
        <ChallengeDetails
          challenge={currentChallenge}
          hintStatus={hintStatus}
          hint={hintText}
          hintError={hintError}
        />
      )}

      {terminalState.activeView === 'editor' && currentChallenge && editorIsReady && (
        <CodeEditorView
          challenge={currentChallenge}
          initialCode={editorCode}
          feedback={editorFeedback}
          onSaveCode={handleSaveCode}
          onCodeChange={handleEditorCodeChange}
          onTestLocally={(code) => runTestLocally(currentChallenge, code)}
          onSubmitSolution={(code) => submitSolution(currentChallenge, code, true)}
          onSelectView={(view) => dispatchTerminalEvent({ type: 'select-view', view })}
          onBack={() => dispatchTerminalEvent({ type: 'back' })}
        />
      )}

      {terminalState.activeView === 'editor' && currentChallenge && !editorIsReady && (
        <Box borderStyle="round" padding={1}>
          <Text color={editorLoadError ? COLORS.error : COLORS.cyan}>
            {editorLoadError
              ? `Impossible de charger la solution : ${editorLoadError}`
              : `Chargement de la solution pour ${currentChallenge.title}…`}
          </Text>
        </Box>
      )}

      {terminalState.activeView === 'tests' && (
        <TestView
          exerciseTitle={currentChallenge?.title || 'Exercice'}
          isTesting={isTesting}
          isDryRun={isDryRun}
          submission={submission}
          error={testError}
          executionTimeMs={executionTimeMs}
          nextExercise={nextChallenge}
          allExercisesCompleted={officialValidationPassed && nextChallenge === null}
        />
      )}

      {terminalState.activeView === 'help' && <HelpView />}
    </Box>
  )
}
