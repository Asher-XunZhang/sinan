// Delivery records live with their project. No project-supplied shell commands,
// remote URLs, or credential fields are accepted through the chat or action API.
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { nextNumber, ruleFor, versionBase } from './numbering.mjs'
import { executionSteps, reviewsWork } from './resumption.mjs'

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const digest = (x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
const key = (x) => typeof x === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(x)
const stages = ['verify', 'publish', 'activate', 'health', 'rollback', 'restored']
const running = new Set(['queued', 'sending', 'waiting', 'unknown', 'paused'])
export const releasing = (r) => running.has(r?.state)
function ensure(value, why) {
  if (!value) throw Error(why)
}
function bytes(path, max = 16 * 1024 * 1024) {
  const st = lstatSync(path)
  ensure(
    st.isFile() && st.nlink === 1 && st.size <= max && realpathSync(path) === path,
    '需要普通文件，不允许链接或超出范围。',
  )
  return readFileSync(path)
}
export function captureArtifact(root, name) {
  if (!name) return
  try {
    return hash(bytes(join(root, name)))
  } catch {
    return null
  }
}
function child(root, ...parts) {
  let dir = realpathSync(root)
  for (const name of parts) {
    ensure(key(name), '发布目录名无效。')
    dir = join(dir, name)
    if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 })
    ensure(lstatSync(dir).isDirectory() && realpathSync(dir) === dir, '发布目录不能包含链接。')
  }
  return dir
}
function put(path, data) {
  const temp = path + '.' + randomUUID()
  writeFileSync(temp, data, { flag: 'wx', mode: 0o600, flush: true })
  renameSync(temp, path)
}
function channel(home, p, config) {
  if (config.target === 'local') return { id: 'local' }
  ensure(key(config.target), '请输入本机已登记的发布目标名称。')
  const path = join(home, 'delivery', 'targets', config.target + '.json')
  let raw, def
  try {
    raw = bytes(path, 32768)
    def = JSON.parse(raw)
  } catch {
    throw Error('未找到有效的本机发布目标。')
  }
  const url = new URL(def.url)
  ensure(
    (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      def.org === p.org &&
      def.project === p.id &&
      def.directory === p.directory &&
      def.kind === config.kind &&
      def.artifact === config.artifact &&
      (!config.source || config.source === def.source) &&
      (!config.auto || def.auto === true) &&
      (!config.rollback || def.rollback === true) &&
      (!def.token || typeof def.token === 'string'),
    '本机授权与项目、交付物或目标不匹配。',
  )
  return { id: hash(raw), url: url.href, token: def.token }
}
export function managedRelease(home, p) {
  if (!home) return
  try {
    const directory = join(home, 'maintenance')
    const route = JSON.parse(bytes(join(directory, 'repair-route.json'), 8192))
    if (route.org !== p.org || route.project !== p.id || route.directory !== p.directory) return
    const { stage, previous, version, job } = JSON.parse(bytes(join(directory, 'cycle.json'), 1024 * 1024))
    return { stage, previous, version, job }
  } catch {
    return
  }
}
function ready(s, p, job, access) {
  return (
    p &&
    p.write &&
    !p.paused &&
    p.review !== 'none' &&
    job?.project === p.id &&
    job.org === p.org &&
    job.directory === p.directory &&
    job.kind === 'work' &&
    job.write &&
    job.status === 'done' &&
    job.outcome === 'done' &&
    !job.replacedBy &&
    p.channel?.id === job.channelId &&
    p.review === job.review &&
    (p.channel.target === 'local' || (access(s, p).networkAccess && job.networkAccess))
  )
}
export function configureRelease(s, p, a, home, access) {
  const managed = managedRelease(home, p)
  if (a.type === 'releaseNumbering') {
    ensure(
      home &&
        !p.repairLease &&
        !releasing(p.release) &&
        p.release?.state !== 'ready' &&
        (!managed || managed.stage === 'idle') &&
        !s.jobs.some(
          (j) =>
            j.project === p.id &&
            j.org === p.org &&
            ['queued', 'running', 'interrupted', 'stopping'].includes(j.status),
        ),
      '请等本项目和发布空闲再修改递增规则。',
    )
    ensure(
      (a.previous || '') === (p.numbering?.id || '') &&
        a.baseline === versionBase(p, managed) &&
        !!managed === a.managed,
      '版本或规则已变化，请刷新。',
    )
    p.numbering = { ...ruleFor(p, managed, a.rule), id: randomUUID() }
    return true
  }
  ensure(home && !p.repairLease && !managed, '已有维护发布程序接管此项目。')
  const r = p.release
  ensure((a.previous || '') === (p.channel?.id || ''), '发布设置已更改，请刷新。')
  if (a.type === 'releaseConfig') {
    ensure(!releasing(r), '请先核对未结束的发布。')
    if (!a.config) {
      delete p.channel
      return true
    }
    const { artifact, target, kind, condition, auto, rollback } = a.config
    ensure(
      p.write &&
        p.review !== 'none' &&
        !s.jobs.some(
          (j) => j.project === p.id && ['queued', 'running', 'interrupted', 'stopping'].includes(j.status),
        ),
      '需开启写入和独立复核，并等项目空闲。',
    )
    ensure(
      ['desktop', 'service', 'package', 'website'].includes(kind) &&
        key(target) &&
        typeof artifact === 'string' &&
        artifact.length <= 240 &&
        artifact.split('/').every((v) => /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(v)) &&
        !artifact.includes('..') &&
        typeof condition === 'string' &&
        condition.trim() &&
        condition.length <= 500,
      '请核对交付类型、项目内相对文件名、目标和验收条件。',
    )
    ensure(target === 'local' || access(s, p).networkAccess, '项目未获联网授权。')
    const cfg = {
      id: randomUUID(),
      artifact,
      target,
      kind,
      condition: condition.trim(),
      auto: auto === true,
      rollback: rollback === true,
    }
    if (a.config.source) {
      ensure(
        cfg.auto &&
          cfg.target !== 'local' &&
          s.projects.some((t) => t.org === p.org && t.id === a.config.source && t.id !== p.id) &&
          !s.projects.some((t) => t.id !== p.id && t.channel?.source === a.config.source),
        '上游修复需要唯一且已授权自动部署的目标。',
      )
      cfg.source = a.config.source
    }
    cfg.grant = channel(home, p, cfg).id
    p.channel = cfg
    return true
  }
  ensure(r && r.id === a.release && p.channel?.id === r.channel, '发布记录已变化。')
  if (a.type === 'releasePause') {
    ensure(releasing(r), '本次发布已结束。')
    if (r.state === 'paused') {
      r.state = r.beforePause
      delete r.beforePause
    } else {
      r.beforePause = r.state === 'sending' ? 'unknown' : r.state
      r.state = 'paused'
    }
    return true
  }
  if (a.type === 'releaseDiscard') {
    ensure(['ready', 'paused', 'unknown'].includes(r.state), '请先暂停发布。')
    r.message = '已停止本地推进。已发出的外部操作仍须在目标核对。'
    r.state = 'stopped'
    return true
  }
  if (a.type === 'releaseStart') {
    ensure(r.state === 'ready', '只能发布本次已签收的版本。')
    r.state = 'queued'
  } else if (a.type === 'releaseRollback') {
    ensure(r.state === 'live' && r.prior && p.channel.rollback, '没有已授权的回退版本。')
    r.stage = 'rollback'
    r.state = 'queued'
  } else {
    ensure(a.type === 'releaseCheck' && r.state === 'unknown', '只能核对结果不明的发布。')
    r.state = 'waiting'
  }
  return true
}

export function prepareRelease(s, j, access, home) {
  const p = s.projects.find((p) => p.id === j.project && p.org === j.org)
  if (
    j.release?.id ||
    !j.channelId ||
    p?.channel?.id !== j.channelId ||
    j.status !== 'done' ||
    releasing(p.release)
  )
    return
  const c = p.channel
  const prior =
    p.liveRelease?.grant === c.grant &&
    p.liveRelease?.kind === c.kind &&
    p.liveRelease?.artifact === c.artifact
      ? p.liveRelease.version
      : null
  const r = {
    job: j.id,
    id: randomUUID(),
    channel: c.id,
    state: 'blocked',
    stage: 'verify',
    events: [],
    created: Date.now(),
    prior,
  }
  p.release = r
  try {
    ensure(ready(s, p, j, access), '任务或当前项目授权不满足发布要求。')
    const steps = executionSteps(j)
    const w = steps.findLast((x) => x.phase === 'work' && x.artifactChanged && !x.advisory)
    ensure(
      w && w.status === 'done' && w.artifact === c.artifact && digest(w.artifactDigest),
      '本次未交付指定文件或文件过大，未发布。',
    )
    const review = steps
      .slice(steps.indexOf(w) + 1)
      .findLast((x) => x.phase === 'review' && reviewsWork(x, w) && !x.advisory)
    ensure(
      review &&
        review.status === 'done' &&
        !review.returnForCorrection &&
        review.artifactDigest === w.artifactDigest &&
        !steps.some((x) => x.actor === review.actor && x.phase === 'work' && x.write !== false) &&
        steps.findLast((x) => x.phase === 'report')?.status === 'done',
      '缺少同一版本的独立复核或最终签收。',
    )
    ensure(captureArtifact(p.directory, c.artifact) === w.artifactDigest, '签收后交付物已变化。')
    r.version = w.artifactDigest
    r.writer = w.actor
    r.reviewer = review.actor
    ensure(prior !== r.version, '目标已有同一版本。')
    ensure(home, '缺少交付归档目录。')
    archive(home, p, r)
    if (c && p.numbering && p.numbering.part !== 'off') {
      const rule = ruleFor(p, null, p.numbering)
      r.numberRule = rule
      r.releaseNumber = nextNumber(rule.base, rule)
      // Reserve after sign-off. A stopped or rolled-back candidate may have
      // already been published. Never reissue its number.
      p.lastNumber = r.releaseNumber
      p.numbering.base = r.releaseNumber
    }
    if (prior && p.liveRelease.releaseNumber) r.priorNumber = p.liveRelease.releaseNumber
    r.state = c.auto ? 'queued' : 'ready'
  } catch (error) {
    r.message = error.code ? '交付文件归档失败，未发布。' : error.message
  }
  j.release = structuredClone(r)
}

function location(home, p, r) {
  ensure(key(p.org) && key(p.id) && key(r.id) && digest(r.version), '无效的发布标识。')
  return child(home, 'delivery', 'runs', p.org, p.id, r.id)
}
function archive(home, p, r) {
  const folder = location(home, p, r)
  const path = join(folder, r.version)
  if (!existsSync(path)) {
    const data = bytes(resolve(p.directory, p.channel.artifact))
    ensure(hash(data) === r.version, '交付物与签收时不一致。')
    put(path, data)
  }
  const data = bytes(path)
  ensure(hash(data) === r.version, '送验原件校验失败。')
  return data
}
function localStep(home, p, r, data) {
  const root = child(home, 'delivery', 'local', p.org, p.id, p.channel.kind)
  const live = join(root, 'active.json')
  const current = () => (existsSync(live) ? JSON.parse(bytes(live, 1024)).version : null)
  const dest = join(root, r.version)
  const ok = () => ({
    status: 'ok',
    version: r.version,
    observed: ['restored', 'rollback'].includes(r.stage) ? r.prior : r.version,
    evidence: '已核对本机交付目录的文件指纹',
  })
  if (r.stage === 'verify') return ok()
  if (r.stage === 'publish') {
    if (!existsSync(dest)) put(dest, data)
    ensure(hash(bytes(dest)) === r.version, '本地发布文件不符。')
  }
  if (['activate', 'rollback'].includes(r.stage)) {
    const to = r.stage === 'activate' ? r.version : r.prior,
      from = to === r.prior ? r.version : r.prior
    ensure(digest(to) && hash(bytes(join(root, to))) === to, '目标文件已变化。')
    if (current() !== to) {
      ensure(current() === from, '目标已切换到其他版本。')
      put(
        live,
        JSON.stringify({ version: to, releaseNumber: to === r.version ? r.releaseNumber : r.priorNumber }),
      )
    }
  }
  if (['health', 'restored'].includes(r.stage)) {
    const v = r.stage === 'health' ? r.version : r.prior
    if (current() !== v || hash(bytes(join(root, v))) !== v)
      return { status: 'failed', version: r.version, evidence: '本地文件或生效指针不匹配。' }
  }
  return ok()
}

async function send(profile, c, r, data, query, signal) {
  const operation = r.id + '-' + r.stage
  const res = await fetch(profile.url, {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...(profile.token ? { Authorization: 'Bearer ' + profile.token } : {}),
    },
    body: JSON.stringify({
      operation,
      action: query ? 'status' : r.stage,
      stage: r.stage,
      kind: c.kind,
      version: r.version,
      prior: r.prior,
      releaseNumber: r.releaseNumber,
      priorNumber: r.priorNumber,
      artifact: c.artifact,
      condition: c.condition,
      ...(!query && ['verify', 'publish'].includes(r.stage) ? { content: data.toString('base64') } : {}),
    }),
  })
  ensure(res.ok && res.body, '目标没有返回有效回执。')
  let raw = ''
  for await (const b of res.body) {
    raw += Buffer.from(b).toString('latin1')
    ensure(raw.length <= 32768, '回执过长。')
  }
  const out = JSON.parse(Buffer.from(raw, 'latin1').toString('utf8'))
  ensure(out.operation === operation && out.version === r.version, '目标版本或操作不匹配。')
  if (r.releaseNumber) ensure(out.releaseNumber === r.releaseNumber, '目标未确认发布编号。')
  return out
}

function advance(p, r, out) {
  const { stage, version, prior } = r
  ensure(['ok', 'failed', 'pending'].includes(out.status) && out.version === version, '结果待核对。')
  if (out.status === 'pending') {
    r.state = 'waiting'
    return
  }
  ensure(
    typeof out.evidence === 'string' && out.evidence.trim() && out.evidence.length <= 2000,
    '缺少发布证据。',
  )
  const check = ['health', 'restored'].includes(stage)
  const observed = stage === 'restored' ? prior : version
  if (out.status === 'ok' && check) ensure(out.observed === observed, '目标未确认生效版本。')
  r.events.push({
    stage,
    at: Date.now(),
    status: out.status,
    evidence: out.evidence,
    observed: check ? out.observed : undefined,
  })
  if (out.status === 'failed') {
    r.message = out.evidence
    if (['activate', 'health'].includes(stage) && p.channel.rollback && prior) {
      r.returnStage = stage
      r.stage = 'rollback'
      r.state = 'queued'
    } else r.state = 'failed'
    return
  }
  if (check) {
    p.liveRelease = {
      version: observed,
      releaseNumber: stage === 'restored' ? r.priorNumber : r.releaseNumber,
      kind: p.channel.kind,
      grant: p.channel.grant,
      artifact: p.channel.artifact,
    }
    r.state = stage === 'restored' ? 'restored' : 'live'
    r.ended = Date.now()
  } else {
    r.stage = stages[stages.indexOf(stage) + 1]
    r.state = 'queued'
  }
}

// Only the trusted local service delivers. A restart asks the target for the
// existing operation. No speculative second upload, activation or rollback.
export function needsCorrection(r) {
  return (
    r &&
    !r.returned &&
    ((r.state === 'failed' && r.stage === 'verify') || (r.state === 'restored' && r.returnStage))
  )
}
export function releaseController(db, home, access, correct) {
  const busy = new Map()
  let closing = false
  async function step(p) {
    const r = p.release
    const query = ['sending', 'waiting'].includes(r.state)
    const token = new AbortController()
    const timer = setTimeout(() => token.abort(), 30000)
    const update = (fn) =>
      db.update((s) => {
        const proj = s.projects.find((v) => v.id === p.id && v.org === p.org)
        const current = proj?.release
        if (current?.id !== r.id || current.stage !== r.stage || current.state === 'paused') return
        return fn(s, proj, current)
      })
    try {
      const profile = channel(home, p, p.channel)
      ensure(profile.id === p.channel.grant, '发布授权已改变。')
      const data = archive(home, p, r)
      const proceed = update((s, proj, row) => {
        if (
          row.state !== r.state ||
          !ready(
            s,
            proj,
            s.jobs.find((j) => j.id === row.job),
            access,
          )
        )
          return false
        row.state = 'sending'
        delete row.error
        return true
      })
      if (!proceed) return
      const out =
        profile.id === 'local'
          ? localStep(home, p, r, data)
          : await send(profile, p.channel, r, data, query, token.signal)
      update((s, proj, row) => {
        if (row.state !== 'sending') return
        advance(proj, row, out)
        if (!releasing(row)) {
          const job = s.jobs.find((j) => j.id === row.job)
          if (job) job.release = structuredClone(row)
        }
      })
    } catch {
      update((_s, _p, row) => {
        if (!releasing(row)) return
        row.state = 'unknown'
        row.error = '未收到可核实的结果。检查目标授权和执行记录，核对时不会重发外部操作。'
      })
    } finally {
      clearTimeout(timer)
    }
  }
  function tick() {
    if (closing) return []
    const s = db.read(),
      runs = []
    for (const p of s.projects) {
      const r = p.release
      if (!r || busy.has(p.id) || p.paused) continue
      const j = s.jobs.find((x) => x.id === r.job)
      if (!ready(s, p, j, access)) continue
      if (needsCorrection(r) && p.channel.auto && correct) {
        // Redrive only after verification failed or rollback was confirmed. Each fix needs its
        // own review and release. Ignore the same rejected bytes on redrive.
        try {
          db.update((d) => {
            const proj = d.projects.find((x) => x.id === p.id)
            const row = proj.release
            if (row.id !== r.id || row.returned) return
            if (
              d.jobs.some(
                (x) =>
                  x.project === p.id &&
                  x.id !== j.id &&
                  (x.created >= j.created ||
                    (x.release?.version === r.version &&
                      x.release?.events?.some((e) => e.status === 'failed'))),
              )
            ) {
              row.returned = 'skipped'
              return
            }
            row.returned = correct(d, proj, j, row)
          })
        } catch {
          db.update((d) => {
            const row = d.projects.find((x) => x.id === p.id)?.release
            if (row?.id === r.id) row.returned = 'skipped'
          })
        }
        continue
      }
      if (!['queued', 'waiting', 'sending'].includes(r.state)) continue
      const promise = step(p).finally(() => busy.delete(p.id))
      busy.set(p.id, promise)
      runs.push(promise)
    }
    return runs
  }
  return {
    tick,
    async stop() {
      closing = true
      await Promise.allSettled(busy.values())
    },
  }
}
