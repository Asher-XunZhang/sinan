#!/usr/bin/env node
import { trialEvidence } from './lib/delivery-trials.mjs'
import { capabilityId } from './lib/capabilities.mjs'
import { withUploads, cleanUploads } from './lib/uploads.mjs'
import { workspace } from './lib/workspace.mjs'
import { attachment } from './lib/attachment.mjs'
import { presenter } from './lib/presentation.mjs'
import { savePackage, previewYaml } from './lib/portable.mjs'
import { listThreads, roleHistory } from './lib/history.mjs'
import { needsConfirmation } from './lib/annotations.mjs'
import { questions } from './lib/dialogue.mjs'
import { directories } from './lib/directories.mjs'
import { login } from './lib/login.mjs'
import { createServer } from 'node:http'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { requestBroker } from './lib/requests.mjs'
import { withIndependentProject } from './lib/independent-project.mjs'
import { nextRequest } from './lib/request-groups.mjs'
import { accounts } from './lib/account.mjs'
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, realpathSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { agents } from './lib/agents.mjs'
import { codexCommand, agentCommand } from './lib/cli.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { openStore } from './lib/store.mjs'
import { optimizer } from './lib/prompt-office.mjs'
import { invoke, scheduler } from './lib/runner.mjs'
import { modelCatalog } from './lib/templates.mjs'
import { check, change, log, queueReason } from './lib/domain.mjs'
import { decisionFacts } from './lib/decision.mjs'

process.umask(0o077)
const self = fileURLToPath(import.meta.url)
const root = dirname(self)
const home = process.env.COUNCIL_HOME || join(homedir(), '.local', 'share', 'codex-council')
const port = Number(process.env.COUNCIL_PORT || 47831)
const host = '127.0.0.1:' + port,
  url = 'http://' + host
const version = '0.11.0'
const headers = { 'x-council': '1' }
const cmd = process.argv[2] || 'start'
const assets = new Map([
  ['/', ['public/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['public/app.js', 'text/javascript; charset=utf-8']],
  ['/app.css', ['public/app.css', 'text/css; charset=utf-8']],
  ['/compass.svg', ['assets/compass.svg', 'image/svg+xml']],
])
async function serve() {
  const models = modelCatalog()
  const tools = agents.map((agent) => ({ ...agent, installed: !!agentCommand(agent.id) }))
  const db = openStore(home, models),
    account = accounts(),
    requests = requestBroker(db),
    queue = scheduler(db, home, undefined, models, undefined, undefined, requests),
    messages = questions(db, realpathSync(join(home, 'review')), undefined, queue),
    screen = presenter(db, home),
    prompts = optimizer(db, realpathSync(join(home, 'review')), invoke, log)
  function tick() {
    queue.tick()
    prompts.tick()?.catch((error) => console.error('提示词优化失败', error.message))
  }
  cleanUploads(db.read())
  const snapshot = () => {
    const s = db.read()
    const events = s.events.map((e) => (e.votes ? { ...e, ...decisionFacts(e) } : e))
    const jobs = s.jobs.map(({ checkScripts, ...j }) =>
      j.status === 'queued' ? { ...j, waitingReason: queueReason(s, j) } : j,
    )
    return {
      ...s,
      orgs: s.orgs.map(({ capabilityArchive, ...o }) => ({
        ...o,
        ...(o.deliveryTrials?.length && { deliveryTrials: trialEvidence(s, o) }),
        capabilityVersions: Object.fromEntries(o.roles.map((r) => [r.id, capabilityId(o, r)])),
      })),
      jobs,
      requests: requests.list(),
      events,
      models,
      version,
      agents: tools,
      serverTime: Date.now(),
    }
  }
  const streams = new Set()
  const server = createServer(async (req, res) => {
    const send = (code, value) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https: http:; media-src 'self' data:; frame-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== url))
      return send(403, { error: '来源无效。' })
    try {
      const asset = assets.get(req.url.split('?')[0])
      if (req.method === 'GET' && asset) {
        const data = readFileSync(join(root, asset[0]))
        res.writeHead(200, { 'Content-Type': asset[1] })
        return res.end(data)
      }
      if (req.headers['x-council'] !== '1') return send(403, { error: '请从司南控制台访问。' })
      if (req.method === 'GET' && req.url === '/api/status')
        return send(200, { service: 'codex-council', pid: process.pid, version, url, agents: tools })
      if (req.method === 'GET' && /^\/api\/trace\/[\w-]{1,80}$/.test(req.url))
        return send(200, db.trace(req.url.slice('/api/trace/'.length)))
      if (req.method === 'GET' && req.url === '/api/state') {
        const tag = '"' + db.read().seq + '"'
        if (req.headers['if-none-match'] === tag) {
          res.writeHead(304)
          return res.end()
        }
        res.setHeader('ETag', tag)
        return send(200, snapshot())
      }
      if (
        req.method === 'POST' &&
        [
          '/api/action',
          '/api/dialogue',
          '/api/workspace',
          '/api/attachment',
          '/api/replies',
          '/api/briefs',
          '/api/titles',
          '/api/threads',
          '/api/directories',
          '/api/yaml',
          '/api/export',
          '/api/import',
        ].includes(req.url)
      ) {
        let body = ''
        req.setEncoding('utf8')
        for await (const chunk of req) {
          body += chunk
          check(
            body.length <=
              (req.url === '/api/export'
                ? 32 * 1024 * 1024 + 32768
                : req.url === '/api/import'
                  ? 16 * 1024 * 1024
                  : req.url === '/api/action'
                    ? 17 * 1024 * 1024
                    : 32768),
            '内容过长。',
          )
        }
        const action =
          req.url === '/api/import' ? { type: 'importOrg', bundle: JSON.parse(body) } : JSON.parse(body)
        if (req.url === '/api/action' && body.length > 1024 * 1024)
          check(
            (action.type === 'settings' && action.section === 'materials') ||
              (action.uploads && JSON.stringify({ ...action, uploads: undefined }).length <= 1024 * 1024),
            '内容过长。',
          )
        if (req.url === '/api/replies') {
          check(
            db.read().orgs.some((o) => o.id === action.org),
            '找不到组织。',
          )
          if (!action.stream) {
            const frames = []
            const release = messages.listen(action.org, (x) => frames.push(x))
            release()
            return send(200, { frames, seq: db.read().seq })
          }
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
          res.flushHeaders()
          const release = messages.listen(action.org, (x) => {
            if (!res.destroyed && !res.writableEnded) {
              if (res.writableLength > 512 * 1024) res.end()
              else res.write(JSON.stringify(x) + '\n')
            }
          })
          const timeout = setTimeout(() => res.end(), 25000)
          const close = () => res.end()
          streams.add(close)
          res.once('close', () => {
            clearTimeout(timeout)
            streams.delete(close)
            release()
          })
          return
        }
        if (req.url === '/api/titles') return send(200, screen.lookupTitles(action))
        if (req.url === '/api/briefs') return send(200, screen.lookup(action))
        if (req.url === '/api/threads') return send(200, await listThreads(action))
        if (req.url === '/api/attachment') return send(200, await attachment(db.read(), action))
        if (req.url === '/api/workspace') {
          const controller = new AbortController()
          res.once('close', () => controller.abort())
          const data = await workspace(db.read(), action, queue, controller.signal)
          if (!res.destroyed) send(200, data)
          return
        }
        if (req.url === '/api/dialogue') return send(200, await roleHistory(db.read(), action))
        if (req.url === '/api/export')
          return send(200, { path: await savePackage(db.read(), action, models) })
        if (req.url === '/api/yaml') return send(200, { source: await previewYaml(db.read(), action) })
        if (req.url === '/api/directories') return send(200, await directories(action))
        if (action.type === 'respond' || action.type === 'confirmMessage') {
          check(
            nextRequest({ ...db.read(), requests: requests.list() }, action.id),
            '该请求已失效，或需要先处理同一任务或对话中更早的问题。请刷新待决策列表。',
          )
        }
        if (req.url === '/api/action' && action.type === 'instanceControl') {
          queue.control(action)
          return send(200, { state: snapshot() })
        }
        if (action.type === 'respond') {
          requests.answer(action)
          return send(200, { state: snapshot() })
        }
        if (action.type === 'account' || action.type === 'agentAccount') {
          const id = action.agent ?? 'codex'
          check(
            agents.some((x) => x.id === id && x.auth) &&
              (action.type === 'account' ? id === 'codex' : !!action.agent),
            '账号操作与 Agent 不匹配。',
          )
          return send(200, { result: await account.handle(action), state: snapshot() })
        }
        if (
          (action.type === 'directRole' || (action.type === 'batch' && action.op === 'directRole')) &&
          needsConfirmation([action.text, ...(action.annotations || []).map((n) => n.annotation)].join(' '))
        ) {
          if (action.type === 'batch') action.op = 'roleMessage'
          else action.type = 'roleMessage'
        }
        const result = withUploads(
          action,
          () => withIndependentProject(action, () => db.update((d) => change(d, action, models))),
          db.read(),
        )
        if (
          ['deleteConversation', 'deleteJob', 'deleteThread', 'removeOrg', 'removeOrgs'].includes(
            action.type,
          )
        )
          cleanUploads(db.read())
        if (['askRole', 'roleMessage', 'teamRequest'].includes(action.type)) messages.ask(action, result)
        if (action.type === 'confirmMessage' && result?.actor) queue.deliver(action.job, result.actor)
        if (action.type === 'confirmMessage' && result?.reply?.type === 'askRole')
          messages.ask(result.reply, result.id)
        if (action.type === 'withdraw') messages.cancel(action.id)
        if (action.type === 'directRole') queue.deliver(action.job, action.actor)
        const stopJob = (id) => {
          messages.cancelTeam(id)
          queue.cancel(id)
        }
        if (action.type === 'cancel') stopJob(action.id)
        if (action.type === 'batch') {
          if (action.op === 'roleMessage') {
            const lanes = []
            result.forEach(({ actor, id }, index) => {
              const i = index % 4
              lanes[i] = messages.ask({ ...action, type: 'roleMessage', actor }, id, lanes[i])
            })
          }
          if (action.op === 'cancel') for (const id of action.ids) stopJob(id)
          if (action.op === 'directRole') for (const actor of action.ids) queue.deliver(action.job, actor)
        }
        tick()
        return send(200, { result, state: snapshot() })
      }
      send(404, { error: '路径无效。' })
    } catch (e) {
      send(400, { error: e.message })
    }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  const timer = setInterval(tick, 5000)
  tick()
  console.log(url)
  let exiting = false
  async function close() {
    if (exiting) return
    exiting = true
    clearInterval(timer)
    for (const closeStream of streams) closeStream()
    await new Promise((resolve) => server.close(resolve))
    await Promise.all([account.stop(), prompts.stop(), queue.stop(), screen.stop(), messages.stop()])
    cleanUploads(db.read())
    db.close()
  }
  process.on('SIGTERM', close)
  process.on('SIGINT', close)
}
async function call(method = 'status', action) {
  const response = await fetch(url + '/api/' + method, {
    headers,
    signal: AbortSignal.timeout(3000),
    ...(action ? { method: 'POST', body: JSON.stringify(action) } : {}),
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.error)
  return data
}
async function main() {
  mkdirSync(home, { recursive: true, mode: 0o700 })
  if (cmd === 'login-off') return login(false, self, home, port)
  if (cmd === 'login-on') {
    check(process.platform === 'darwin', '登录自启只支持 macOS。')
    check(
      !existsSync(join(homedir(), 'Library', 'LaunchAgents', 'local.sinan.codex-council.plist')),
      '已存在自启配置。更新前请先关闭自启。',
    )
    const status = await call().catch(() => null)
    if (status?.service === 'codex-council') {
      const state = await call('state')
      check(
        !state.jobs.some((j) => ['queued', 'running', 'stopping'].includes(j.status)),
        '请等待当前任务结束后再切换自启。',
      )
      process.kill(status.pid, 'SIGTERM')
      for (let i = 0; i < 60; i++) {
        await wait(100)
        try {
          process.kill(status.pid, 0)
        } catch {
          break
        }
      }
    }
    login(true, self, home, port)
    for (let i = 0; i < 60; i++) {
      await wait(100)
      if ((await call().catch(() => null))?.service === 'codex-council') return console.log(url)
    }
    throw Error('已写入自启配置，服务暂未就绪。请检查 service.log。')
  }
  if (cmd === 'serve') return serve()
  if (cmd === 'start') {
    const status = await call().catch(() => null)
    if (status?.service === 'codex-council') return console.log(url)
    const log = openSync(join(home, 'service.log'), 'a')
    const env = { ...process.env, COUNCIL_CODEX: codexCommand() }
    for (const k of Object.keys(env)) if (k.startsWith('CODEX_') && k !== 'CODEX_HOME') delete env[k]
    const child = spawn(process.execPath, [self, 'serve'], {
      detached: true,
      windowsHide: true,
      stdio: ['ignore', log, log],
      cwd: home,
      env,
    })
    closeSync(log)
    child.unref()
    for (let i = 0; i < 50; i++) {
      await wait(100)
      if ((await call().catch(() => null))?.service === 'codex-council') return console.log(url)
      if (child.exitCode !== null) break
    }
    throw Error('未能启动。请查看 ' + join(home, 'service.log'))
  }
  if (cmd === 'stop') {
    const result = await call()
    check(
      result.service === 'codex-council' && Number.isInteger(result.pid) && result.pid > 1,
      '服务标识不匹配。',
    )
    process.kill(result.pid, 'SIGTERM')
    return
  }
  if (cmd === 'brief') {
    const s = await call('state')
    const decisions = new Map(s.events.filter((e) => e.job).map((e) => [e.job, e]))
    const jobs = s.jobs.filter((j) => !process.argv[3] || j.id === process.argv[3]).slice(0, 12)
    return console.log(
      JSON.stringify(
        {
          orgs: s.orgs.map(({ id, name, rev, policy }) => ({ id, name, rev, policy })),
          projects: s.projects,
          jobs: jobs.map(
            ({
              id,
              org,
              project,
              goal,
              phase,
              status,
              steps,
              message,
              conflicts,
              study,
              sessions,
              reflections,
            }) => ({
              id,
              org,
              project,
              goal,
              phase,
              status,
              message,
              sessions: sessions?.map(({ role, threadId, turns, status }) => ({
                role,
                threadId,
                turns,
                status,
              })),
              reflections: reflections?.map(({ role, status, error }) => ({ role, status, error })),
              conflicts: conflicts?.map(({ target, status, resolution }) => ({
                target,
                status,
                resolution,
              })),
              study: study && {
                selected: study.threads.length,
                turns: study.turns,
                scope: study.project,
                mode: 'suggest',
              },
              report: steps.find((x) => x.phase === 'report')?.summary,
              decision: decisions.get(id)?.proposal,
              undone: decisions.get(id)?.undone,
              ...decisionFacts(decisions.get(id)),
            }),
          ),
        },
        null,
        2,
      ),
    )
  }
  if (cmd === 'trace') {
    const id = process.argv[3] || ''
    check(/^[\w-]{1,80}$/.test(id), '请指定任务 ID。')
    return console.log(JSON.stringify(await call('trace/' + id), null, 2))
  }
  if (cmd === 'export-legacy') {
    const { exportLegacy } = await import('./lib/persistence.mjs')
    check(!!process.argv[3], '请指定一个尚不存在的导出文件。')
    return exportLegacy(home, process.argv[3])
  }
  if (cmd === 'status') return console.log(JSON.stringify(await call('state'), null, 2))
  if (cmd === 'act') {
    const input = JSON.parse(process.argv[3] || readFileSync(0, 'utf8'))
    const { result, state } = await call('action', input)
    return console.log(JSON.stringify({ result, seq: state.seq }))
  }
  throw Error(
    'node council.mjs start | serve | brief | status | trace JOB | export-legacy FILE | act | stop | login-on | login-off',
  )
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
