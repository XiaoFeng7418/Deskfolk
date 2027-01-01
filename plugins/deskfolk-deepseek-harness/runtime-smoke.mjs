#!/usr/bin/env node
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as deskfolk from './plugin.mjs'

const runtimes = new Map([
  ['0.2.1-rc.2', '4.0.5'],
  ['0.3.0-rc.4', '4.2.1'],
  ['0.3.0-rc.5', '4.2.1'],
  ['0.4.0-alpha.1', '4.2.2-alpha.3'],
  ['0.4.0-rc.2', '4.3.0'],
  ['0.4.1-alpha.1', '4.3.1-alpha.1'],
  ['0.4.1-alpha.2', '4.3.1-alpha.3'],
])

const help = `Exercise Deskfolk with the real, pinned Harness runtime in an isolated fixture.

  node plugins/deskfolk-deepseek-harness/runtime-smoke.mjs --runtime-dir .cache/harness-runtime-smoke

The directory must contain the runtime's package.json and node_modules.
Supported dsh versions: ${[...runtimes.keys()].join(', ')}.
No Harness application, user profile, API key or model request is used.
`

export async function runRuntimeSmoke(runtimeDirectory) {
  const runtimeRoot = path.resolve(runtimeDirectory)
  const require = createRequire(path.join(runtimeRoot, 'package.json'))
  const harness = require('@deepseek-ai/dsh-session/package.json').version
  const cordis = runtimes.get(harness)
  assert(cordis, `Unsupported smoke runtime: ${harness}`)
  const splitStore = harness !== '0.2.1-rc.2'
  const currentContracts = harness.startsWith('0.4.1-alpha.')
  const appendAdmission = harness === '0.4.1-alpha.2'
  const versions = {
    '@deepseek-ai/cordis': cordis,
    '@deepseek-ai/dsh-scope': harness,
    '@deepseek-ai/dsh-session': harness,
    '@deepseek-ai/dsh-session-projection': harness,
    ...(splitStore && {
      '@deepseek-ai/dsh-session-store': harness,
      '@deepseek-ai/dsh-session-data-persisted': harness,
    }),
    ...(currentContracts && {
      '@deepseek-ai/dsh-user-questions': harness,
      '@deepseek-ai/dsh-agent': harness,
      '@deepseek-ai/dsh-typert-protocol': harness,
    }),
  }
  const modules = {}
  for (const [name, version] of Object.entries(versions)) {
    try {
      const manifest = await import(pathToFileURL(require.resolve(`${name}/package.json`)).href, { with: { type: 'json' } })
      assert.equal(manifest.default.version, version, `Expected pinned ${name}@${version}`)
      modules[name] = await import(pathToFileURL(require.resolve(name)).href)
    } catch (error) {
      throw new Error(`Cannot load ${name}@${version} from --runtime-dir: ${error.message}`)
    }
  }
  const { Context } = modules['@deepseek-ai/cordis']
  const { scopeTarget } = modules['@deepseek-ai/dsh-scope']
  const { default: SessionStore } = modules[splitStore ? '@deepseek-ai/dsh-session-store' : '@deepseek-ai/dsh-session']
  const { default: SessionProjectionRegistry } = modules['@deepseek-ai/dsh-session-projection']
  const bodies = []
  const fixtureToken = 'f'.repeat(64)
  let serverFailure
  const server = createServer(async (request, response) => {
    try {
      let text = ''
      for await (const chunk of request) text += chunk
      assert.equal(request.url, '/deepseek-harness')
      assert.equal(request.headers.authorization, `Bearer ${fixtureToken}`)
      bodies.push(JSON.parse(text))
      response.writeHead(200); response.end('{}')
    } catch (error) {
      serverFailure = error
      response.writeHead(500); response.end('{}')
    }
  })
  const priorPetDirectory = process.env.PET_USER_DATA
  let directory, ctx, plugin
  const waitFor = async predicate => {
    const deadline = Date.now() + 3_000
    while (!predicate()) {
      if (serverFailure) throw serverFailure
      if (Date.now() > deadline) throw new Error('Timed out waiting for Harness runtime state')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    directory = await mkdtemp(path.join(runtimeRoot, 'deskfolk-smoke-data-'))
    await writeFile(path.join(directory, 'bridge.json'), JSON.stringify({ port: server.address().port, token: fixtureToken }))
    await writeFile(path.join(directory, 'preferences.json'), JSON.stringify({ startWithDeepSeekHarness: false }))
    process.env.PET_USER_DATA = directory
    ctx = new Context()
    // The 0.3+ SessionData service keeps logs in memory when no storage backend is mounted.
    if (splitStore) await ctx.plugin(modules['@deepseek-ai/dsh-session-data-persisted'].default)
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    // Mount a minimal workingDirectory projection with the event name used by each host.
    const move = splitStore ? 'workspace-root/change' : 'working-directory/change'
    // Resolve the projection package's own schema dependency even when npm nests it.
    const projectionRequire = createRequire(require.resolve('@deepseek-ai/dsh-session-projection/package.json'))
    const directorySchema = projectionRequire('zod').string().nullable()
    await ctx.sessionProjections.register({
      key: 'workingDirectory', stateVersion: 1, stateSchema: directorySchema,
      init: header => header.cwd ?? null,
      apply: (state, event) => event.type === move ? event.data.cwd : state,
      wire: { viewSchema: directorySchema, view: state => state },
    })
    const agents = new Map()
    if (appendAdmission) await ctx.plugin(modules['@deepseek-ai/dsh-agent'].AgentRegistry)
    else ctx.provide('agents', { get: id => agents.get(id), list: () => [...agents.values()] })
    if (currentContracts) await ctx.plugin(modules['@deepseek-ai/dsh-user-questions'].default)
    const id = 'runtime-smoke-main', meta = { cwd: runtimeRoot }
    let session
    if (splitStore) {
      const header = modules['@deepseek-ai/dsh-session'].buildSessionHeader(id, meta)
      const data = await ctx.sessionData.create(header)
      ctx.effect(() => () => data.close(), 'smoke.closeSessionData')
      session = ctx.sessions.prepare(data, { mode: 'create' })
      await data.flush()
      ctx.effect(() => ctx.sessions.enter(session), 'smoke.enterSession')
      ctx.sessions.announce(session)
    } else {
      session = ctx.sessions.create(id, { meta })
    }
    const agent = { id: session.id, session, status: 'idle' }
    const target = scopeTarget(agent, agent)
    let detachAgent
    if (appendAdmission) detachAgent = ctx.agents.enter(agent)
    else agents.set(agent.id, agent)
    const answer = { answers: [{ id: 'smoke', selected: ['OK'] }] }
    let respond = () => answer
    ctx.on('user-questions/request', async request => respond(request))
    // Cordis 4.3.1-alpha.3 fibers are thenable and await to the plugin value.
    // Keep the lifecycle handle separately on both old and new runtimes.
    plugin = ctx.plugin(deskfolk)
    await plugin
    assert.equal(plugin.state, 2) // FiberState.ACTIVE is a type-only const enum.
    await waitFor(() => bodies.some(body => body.event === 'snapshot'))

    let downstreamCreated = 0
    ctx.on('agent/created', () => { downstreamCreated++ })
    if (appendAdmission) await ctx.agents.announce(agent, 'create')
    else assert.equal(await ctx.serial(target, 'agent/created', { agent, source: 'create' }), undefined)
    assert.equal(downstreamCreated, 1, 'The observer must not claim a serial lifecycle event')
    if (currentContracts) {
      let reached = false
      ctx.on('deskfolk-smoke/bail', () => null)
      ctx.on('deskfolk-smoke/bail', () => undefined)
      ctx.on('deskfolk-smoke/bail', () => false)
      ctx.on('deskfolk-smoke/bail', () => { reached = true })
      assert.equal(ctx.bail('deskfolk-smoke/bail'), false)
      assert.equal(await ctx.serial('deskfolk-smoke/bail'), false)
      assert.equal(reached, false, 'Cordis 4.3 must stop only at the false probe')
    }
    if (appendAdmission) {
      // Rejected candidates never enter the committed event stream observed
      // by Deskfolk, including atomic batches and non-Error thrown values.
      const beforeRejectedAppend = bodies.length
      const originalLength = session.snapshotEvents().length
      const rejection = new Error('PRIVATE_APPEND_REJECTION')
      const stopAdmission = ctx.on('session/before-append', (_, event) => {
        if (event.type === 'approval/asked') return rejection
        if (event.type === 'turn/start') throw 'PRIVATE_APPEND_THROW'
      }, { global: true })
      assert.throws(() => session.append('approval/asked', { id: 'rejected' }), error => error === rejection)
      assert.throws(() => session.append('turn/start', { turn: 99 }), error => error === 'PRIVATE_APPEND_THROW')
      assert.throws(() => session.append([
        [move, { cwd: 'PRIVATE_REJECTED_DIRECTORY' }],
        ['approval/asked', { id: 'rejected-batch' }],
      ]), error => error === rejection)
      stopAdmission()
      await new Promise(resolve => setTimeout(resolve, 30))
      assert.equal(session.snapshotEvents().length, originalLength)
      assert.equal(bodies.length, beforeRejectedAppend, 'Rejected events must not reach Deskfolk')
    }
    session.append(move, { cwd: directory })
    agent.status = 'running'
    session.append('turn/start', { turn: 1 })
    ctx.emit(target, 'agent/status', { agent, status: 'running' })
    session.append('approval/asked', { id: 'approval-smoke', toolName: 'bash', callId: 'smoke-call' })
    session.append('approval/decided', { id: 'approval-smoke', outcome: 'allowed-once' })
    const result = { isError: false, value: 'opaque-private-result' }
    const returned = await ctx.waterfall(target, 'tools/execute', {
      agent, callId: 'smoke-call', name: 'bash', arguments: { secret: 'PRIVATE_ARGUMENT' },
    }, () => Promise.resolve(result))
    assert.equal(returned, result)
    const nestedResult = await ctx.waterfall(target, 'tools/execute', {
      agent, callId: 'program', name: 'run_code', arguments: { code: 'PRIVATE_PROGRAM' },
    }, () => ctx.waterfall(target, 'tools/execute', {
      agent, callId: 'program:edit', name: 'edit', arguments: { text: 'PRIVATE_EDIT' },
    }, () => Promise.resolve(result)))
    assert.equal(nestedResult, result)
    const request = { agent, questions: [{ id: 'smoke', question: 'PRIVATE_QUESTION' }], wait: { callId: 'smoke-question' } }
    const answered = await ctx.waterfall(target, 'user-questions/request', request, () => {
      throw new Error('The existing answerer should have claimed the request')
    })
    assert.equal(answered, answer)
    if (splitStore) {
      const permission = { agent, timeout: { id: 'cua' }, questions: [{
        id: 'smoke', question: 'PRIVATE_PERMISSION', intent: { kind: 'approval', approve: 'OK', reject: 'Cancel' },
      }] }
      assert.equal(await ctx.waterfall(target, 'user-questions/request', permission, () => undefined), answer)
    }
    const rejection = new Error('PRIVATE_TOOL_FAILURE')
    await assert.rejects(ctx.waterfall(target, 'tools/execute', {
      agent, callId: 'failed-call', name: 'edit',
    }, () => Promise.reject(rejection)), error => error === rejection)

    // Restart with native waterfalls still in flight. Completion of the old
    // execution must preserve its result without publishing into the new one.
    const oldTool = Promise.withResolvers(), oldQuestion = Promise.withResolvers()
    respond = () => oldQuestion.promise
    const oldResult = ctx.waterfall(target, 'tools/execute', {
      agent, callId: 'restart-tool', name: 'pwsh',
    }, () => oldTool.promise)
    const oldAnswer = ctx.waterfall(target, 'user-questions/request', {
      agent, wait: { callId: 'restart-question' }, questions: [],
    }, () => undefined)
    await waitFor(() => bodies.some(body => body.event === 'input/required' && body.callId === 'restart-question'))
    const oldStream = bodies.at(-1).streamId
    const retainedSignal = plugin.signal, fiberId = plugin.id
    const restarting = plugin.restart()
    if (currentContracts) assert.equal(retainedSignal.aborted, true, 'Unloading aborts the retained signal synchronously')
    await restarting
    assert.equal(plugin.state, 2)
    if (currentContracts) {
      assert.equal(plugin.id, fiberId)
      assert.equal(plugin.isLive, true)
      assert.equal(plugin.signal.aborted, false)
      assert.notEqual(plugin.signal, retainedSignal)
    }
    await waitFor(() => bodies.some(body => body.event === 'snapshot' && body.streamId !== oldStream))
    const newStream = bodies.at(-1).streamId
    assert.deepEqual(bodies.at(-1).pendingInputs, [])
    assert.deepEqual(bodies.at(-1).activeTools, [])
    const newTool = Promise.withResolvers()
    const newResult = ctx.waterfall(target, 'tools/execute', {
      agent, callId: 'restart-tool', name: 'write',
    }, () => newTool.promise)
    await waitFor(() => bodies.some(body => body.streamId === newStream && body.callId === 'restart-tool'))
    const countBeforeOldSettlement = bodies.length
    oldTool.resolve(result); oldQuestion.resolve(answer)
    assert.equal(await oldResult, result)
    assert.equal(await oldAnswer, answer)
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(bodies.length, countBeforeOldSettlement, 'An unloaded observer must stay silent')
    newTool.resolve(result)
    assert.equal(await newResult, result)
    respond = () => answer

    if (currentContracts) {
      // The official userQuestions projection folds a continued PTC question.
      // The inbox and admitting projections represent submitted work.
      session.append('request/header', { reason: 'initial', header: {
        config: { provider: 'smoke', model: 'smoke' },
        tools: [{ name: 'ask_user_question', description: 'PRIVATE_SCHEMA',
          parameters: { type: 'object', properties: { timeout: { type: 'number' } } } }],
      } })
      session.append('tool/ptc-dispatch', { turn: 1, step: 1, callId: 'program-question',
        subCallId: 'continued-ptc', name: 'ask_user_question',
        arguments: { questions: [{ id: 'smoke', question: 'PRIVATE_PTC_QUESTION' }] },
        content: [{ type: 'text', text: JSON.stringify({ pending: true, callId: 'continued-ptc' }) }],
      })
      await waitFor(() => bodies.some(body => body.pendingInputs?.some(input => input.id === 'continued-ptc')))
    }
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    if (currentContracts) {
      await waitFor(() => bodies.some(body => body.turnComplete && body.pendingInputs?.some(input => input.id === 'continued-ptc')))
      const beforeLateReply = bodies.length
      session.append('user/message', { id: 'late-reply', role: 'user',
        source: { kind: 'user-question-reply', callId: 'continued-ptc', outcome: 'answered' },
        content: [{ type: 'text', text: JSON.stringify({ answers: [{ id: 'smoke', selected: ['PRIVATE_PTC_ANSWER'] }] }) }],
      }, { surfaceOp: 'append' })
      await waitFor(() => bodies.slice(beforeLateReply).some(body => body.event === 'snapshot'
        && body.turnComplete && body.status === 'idle' && body.pendingInputs.length === 0))
    }
    agent.status = 'idle'
    ctx.emit(target, 'agent/status', { agent, status: 'idle' })
    await waitFor(() => bodies.some(body => body.event === 'agent/status' && body.status === 'idle' && body.turn === 1))
    if (appendAdmission) {
      // Session deletion releases its held Agent through this native registry
      // detach edge. In-flight native calls still return their original values.
      session.append('turn/start', { turn: 2 })
      const deletedTool = Promise.withResolvers(), deletedQuestion = Promise.withResolvers()
      respond = () => deletedQuestion.promise
      const toolAtDeletion = ctx.waterfall(target, 'tools/execute', {
        agent, callId: 'deleted-tool', name: 'edit',
      }, () => deletedTool.promise)
      const questionAtDeletion = ctx.waterfall(target, 'user-questions/request', {
        agent, wait: { callId: 'deleted-question' }, questions: [],
      }, () => undefined)
      await waitFor(() => bodies.some(body => body.callId === 'deleted-question'))
      detachAgent()
      assert.equal(ctx.agents.get(agent.id), undefined)
      await waitFor(() => bodies.some(body => body.event === 'agent/disposed'))
      const disposed = bodies.findLast(body => body.event === 'agent/disposed')
      assert.equal(disposed.status, 'idle')
      assert.deepEqual(disposed.pendingInputs, [])
      assert.deepEqual(disposed.activeTools, [])
      const beforeDeletedSettlement = bodies.length
      deletedTool.resolve(result); deletedQuestion.resolve(answer)
      assert.equal(await toolAtDeletion, result)
      assert.equal(await questionAtDeletion, answer)
      await new Promise(resolve => setTimeout(resolve, 30))
      assert.equal(bodies.length, beforeDeletedSettlement)
    } else ctx.emit(target, 'agent/disposed', { agent })
    await waitFor(() => bodies.some(body => body.event === 'agent/disposed'))

    assert(bodies.some(body => body.event === 'turn/start' && body.cwd === directory))
    for (const callId of splitStore ? ['approval:approval-smoke', 'timeout:cua'] : ['approval:approval-smoke']) {
      for (const event of ['input/required', 'input/resolved']) {
        assert(bodies.some(body => body.event === event && body.kind === 'approval' && body.callId === callId))
      }
    }
    assert(bodies.some(body => body.event === 'input/required' && body.kind === 'question'))
    assert(bodies.some(body => body.event === 'tool/call' && body.toolName === 'bash'))
    assert(bodies.some(body => body.event === 'tool/call' && body.callId === 'program:edit'
      && body.activeTools.some(tool => tool.id === 'program') && body.activeTools.some(tool => tool.id === 'program:edit')))
    assert(bodies.some(body => body.event === 'turn/end' && body.reason === 'completed'))
    const encoded = JSON.stringify(bodies)
    for (const forbidden of ['PRIVATE_', 'opaque-private-result']) {
      assert(!encoded.includes(forbidden), 'Private fixture text reached the bridge')
    }
    const disposalSignal = plugin.signal
    const disposing = plugin.dispose()
    if (currentContracts) assert.equal(disposalSignal.aborted, true)
    await disposing
    if (currentContracts) {
      assert.equal(plugin.id, fiberId)
      assert.equal(plugin.isDisposed, true)
      const { FiberError } = modules['@deepseek-ai/cordis']
      await assert.rejects(plugin.restart(), error => FiberError.is(error) && error.code === 'DISPOSED')
    }
    const countAfterDisposal = bodies.length
    await ctx.waterfall(target, 'tools/execute', { agent, callId: 'after-dispose', name: 'bash' }, () => Promise.resolve(result))
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(bodies.length, countAfterDisposal)
    if (serverFailure) throw serverFailure
    return {
      ok: true,
      runtime: versions,
      observedEvents: [...new Set(bodies.map(body => body.event))],
      nativeAnswerAndResultPreserved: true,
      passiveLifecycleDispatchPreserved: true,
      nestedProgramExecutionObserved: true,
      restartPreservedInflightResults: true,
      ...(currentContracts && { synchronousUnloadSignal: true, nativeContinuedPtcQuestionSettled: true }),
      ...(appendAdmission && { rejectedAppendStayedSilent: true, nativeRegistryDisposalClearedPendingCalls: true }),
      privateTextAbsent: true,
      unloadRemovedListeners: true,
    }
  } finally {
    try {
      await ctx?.fiber.dispose()
    } finally {
      if (priorPetDirectory === undefined) delete process.env.PET_USER_DATA
      else process.env.PET_USER_DATA = priorPetDirectory
      server.closeAllConnections()
      if (server.listening) await new Promise(resolve => server.close(resolve))
      if (directory) {
        if (path.dirname(directory) !== runtimeRoot || !path.basename(directory).startsWith('deskfolk-smoke-data-')) {
          throw new Error('Unexpected smoke fixture cleanup target')
        }
        await rm(directory, { recursive: true, force: true })
      }
    }
  }
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
if (isMain) {
  try {
    const argv = process.argv.slice(2)
    if (argv.length === 1 && argv[0] === '--help') console.log(help)
    else {
      if (argv.length !== 2 || argv[0] !== '--runtime-dir' || !argv[1] || argv[1].startsWith('--')) {
        throw new Error('Specify --runtime-dir <directory>; use --help for usage')
      }
      console.log(JSON.stringify(await runRuntimeSmoke(argv[1]), null, 2))
    }
  } catch (error) {
    console.error(`Deskfolk Harness runtime smoke: ${error.message}`)
    process.exitCode = 1
  }
}
