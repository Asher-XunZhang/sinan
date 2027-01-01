import assert from 'node:assert/strict'
import { hash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'
import { change, claim, finish } from '../plugins/codex-council/lib/domain.mjs'
import { requestBroker } from '../plugins/codex-council/lib/requests.mjs'
import { dimensions } from '../plugins/codex-council/lib/acceptance.mjs'

function fixture(seed, directory, review) {
  const state = structuredClone(seed)
  const org = state.orgs[0]
  const lead = org.roles.find((r) => !r.parent)
  const [worker, peer, sibling] = org.roles.filter((r) => r.parent === lead.id)
  const reviewer = review === 'parent' ? lead : peer
  const act = (action) => change(state, { org: org.id, rev: org.rev, ...action }, state.models)
  const id = act({
    type: 'project',
    directory,
    name: '档案校对',
    goal: '检查导出记录',
    review: review === 'fixed' ? reviewer.id : review,
    write: true,
  })
  const job = claim(state, act({ type: 'run', id }))
  const at = job.started
  const branch = '1.1'
  const files = [
    { path: 'export.txt', digest: '1'.repeat(64), mode: 420 },
    { path: 'index.txt', digest: '2'.repeat(64), mode: 420 },
  ]
  const criteria = {},
    coverage = {}
  for (const [key, name] of Object.entries(dimensions)) {
    criteria[key] = { required: true, test: name + '核验' }
    coverage[key] = { status: 'pass', evidence: name + '已核对' }
  }
  const common = { branch, subject: worker.id, at, status: 'done' }
  const work = {
    ...common,
    phase: 'work',
    attempt: 1,
    actor: worker.id,
    role: worker.title,
    assignedBy: lead.id,
    via: '直属',
    summary: '生成两份文件',
    instanceId: 'writer',
    workerId: 'writer',
    instanceNumber: 1,
    independent: true,
    evidence: { source: 'export.txt', verified: '导出文件齐全', gaps: '' },
    published: files,
    ...(review === 'adaptive' && {
      reviewPlan: { reviewer: peer.id, title: peer.title, reason: '熟悉导出格式', by: lead.id },
    }),
  }
  const assigned = { actor: reviewer.id, role: reviewer.title }
  const check = {
    ...common,
    ...assigned,
    phase: 'review',
    attempt: 1,
    instanceId: 'checker',
    instanceNumber: 1,
    workerId: 'writer',
    reviewOf: 'writer',
    independent: true,
    summary: '验证导出记录',
    checks: { mode: 'full', method: '逐行检查', verified: '两份文件数据一致', gaps: '' },
    coverage,
    reviewedFiles: structuredClone(files).reverse(),
  }
  job.steps = [{ ...common, ...assigned, phase: 'criteria', criteria }, work]
  const waiting = {
    ...assigned,
    key: 'review',
    branch,
    attempt: 1,
    instanceId: 'checker',
    instanceNumber: 1,
    workerId: work.instanceId,
    since: at,
    phase: 'waiting',
    waitingFor: 'review',
    waitReason: 'actor',
    task: '复核导出记录',
  }
  const dependency = {
    branch: '1.2',
    role: sibling.title,
    actor: sibling.id,
    at,
    upstream: [worker.title],
    upstreamBranches: [branch],
  }
  const other = {
    key: 'other',
    phase: 'work',
    branch: '1.2',
    actor: sibling.id,
    role: sibling.title,
    attempt: 1,
    since: at,
    task: '校对索引',
  }
  return { state, job, check, work, waiting, dependency, other, review }
}

async function text(locator) {
  await locator.waitFor()
  const value = (await locator.innerText()).replace(/\s+/g, ' ').trim()
  assert.ok(value, '摘要字段为空')
  return value
}

async function fits(locator) {
  await locator.waitFor()
  assert.ok(await locator.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), String(locator))
}

// Capture the focus before any locator.press() or focus() can move it.
async function focusOn(button) {
  await button.waitFor()
  return button.evaluate(async (el) => {
    await new Promise(requestAnimationFrame)
    const active = document.activeElement
    return active !== document.body && active === el && el.tagName === 'BUTTON'
      ? true
      : active.tagName + (active.className ? '.' + active.className : '')
  })
}

async function disclosure(facts, index) {
  const toggle = facts.locator('.facts-actions > button').nth(index)
  await toggle.press('Enter')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  const panel = facts.locator('.facts-panel').nth(index)
  assert.equal(await toggle.getAttribute('aria-controls'), await panel.getAttribute('id'))
  await fits(panel)
  return panel
}

async function readSummary(root, office = false) {
  // Only the main fields qualify. The preview, timeline and branch rows may all
  // name the right reviewer even when the primary status/owner have been lost.
  const line = root.locator(office ? '.report-facts' : '.facts-line')
  const phase = await text(
    office ? root.locator('.report-state') : root.locator('.facts-line [role=status]'),
  )
  await fits(line)
  const fields = await line.locator(':scope :visible').evaluateAll((items) => {
    const visible = items.filter((el) => el instanceof HTMLElement && !el.closest('[role=status], time'))
    const value = (el) => el.innerText.normalize('NFKC').replace(/\s+/g, ' ').trim()
    return visible.map((el) => ({
      value: value(el),
      nested: visible.filter((child) => child !== el && el.contains(child)).map(value),
    }))
  })
  return { phase, fields }
}

// Select the smallest visible container holding both caption and value,
// even when several fields share a layout group.
function fieldsMatching({ fields }, test) {
  return fields.filter(({ value, nested }) => test(value) && !nested.some(test)).map((field) => field.value)
}

// Bind labels within each entry, never positions. If a caption changes, use
// the isolated owner-only / upstream-only controls to identify it once. Never
// search for the expected role in another field of the case being checked.
function fieldReader(entry, control, label, role, expectEqual) {
  if (control && !control.fields.some(({ value }) => value.startsWith(label))) {
    const candidates = fieldsMatching(control, (value) => value.indexOf(role) > 0)
    const caption = candidates.length === 1 && candidates[0].split(role)[0].replace(/[\s:]+$/, '')
    // A broken control must still be checked. Do not borrow a different
    // field's label or abort the remaining entries when calibration fails.
    if (caption && !['当前岗位', '依赖事项', '交付依据'].includes(caption)) {
      console.log('Check caption', entry, { label, caption })
      label = caption
    }
  }
  return (summary, key, optional = false) => {
    const found = fieldsMatching(
      summary,
      (v) => v.startsWith(label) && v.slice(label.length).replace(/^[\s:]+/, ''),
    )
    if (optional && !found.length) return ''
    expectEqual(key + '/' + label + '/count', found.length, 1)
    return found.map((v) => v.slice(label.length).replace(/^[\s:]+/, '')).join(' ')
  }
}

// Summary fields have no machine-readable phase. Check the complete reference
// labels independently of the app. For new copy, test state separation only
// and print the actual field for human review. Never infer a phase from prose.
function statusChecks(expectEqual) {
  const normalize = (label) => label.normalize('NFKC').replace(/\s+/gu, '')
  const reference = {
    'waiting:review': '等待复核',
    review: '复核中',
    'waiting:work': '等待执行',
    work: '执行中',
    upstream: '等待上游',
    running: '进行中',
    done: '已完成',
    failed: '执行失败',
    pending: '复核待核实',
    rejected: '复核未放行',
    verified: '有复核依据',
  }
  const observed = new Map()
  const byLabel = new Map(Object.entries(reference).map(([code, label]) => [normalize(label), code]))
  byLabel.set('正在复核', 'review')
  byLabel.set('复核排队中', 'waiting:review')
  // A task status, scheduling state or missing result is not a review phase.
  // Keep these current UI fallbacks out of the new-copy path even if they
  // occur in just one snapshot. A parallel group may have its own summary.
  const fallback = {
    queue: [
      '等待中',
      '已排队',
      '等待调度',
      '等待角色',
      '等待执行名额',
      '等待岗位空闲',
      '等待同岗名额',
      '等待项目目录释放',
    ],
    decision: ['待你确认', '待决策'],
    unknown: ['待核实', '结果待核实'],
    planning: ['安排复核', '等待安排复核', '制定独立验收条件'],
    rework: ['返工中', '已退回'],
    blocked: ['受阻', '执行受阻', '已结束（受阻）'],
    stopped: ['停止中', '已停止', '已取消', '中断待核对'],
  }
  const otherStage = new Map(
    Object.entries(fallback).flatMap(([state, labels]) => labels.map((label) => [normalize(label), state])),
  )
  return (key, value, expected, alternative) => {
    assert.ok(value, key)
    const label = normalize(value)
    const review = expected === 'waiting:review' || expected === 'review'
    const code = byLabel.get(label) ?? (review && otherStage.get(label))
    if (code) {
      if (code !== expected && code !== alternative)
        expectEqual(key + ' ' + value, code, alternative ? [expected, alternative] : expected)
      return
    }
    // A branch stage can describe either completed work or a pending review.
    // Keep both possibilities until a separate field disambiguates the label.
    const allowed = alternative ? [expected, alternative] : [expected]
    const prior = observed.get(label)
    if (!prior) console.log('Check wording', key, { allowed, value })
    const compatible = prior ? prior.filter((state) => allowed.includes(state)) : allowed
    if (compatible.length) observed.set(label, compatible)
    else expectEqual(key + ' ' + value, prior, allowed)
  }
}

const fields = (value) => value.split('·').map((x) => x.trim())
const liveState = (x) => (x.phase === 'waiting' ? x.phase + ':' + x.waitingFor : x.phase)
const branchIds = (value) => value.match(/\d+(?:\.\d+)+/g) || []
const unique = (values) => [...new Set(values)].sort()

// The API pairs upstream[i] with upstreamBranches[i]. Keep both ends of
// each edge together when normalizing display order, including repeated roles.
function waitEdges(branch, role, branches, roles) {
  return Array.from({ length: Math.max(1, branches.length, roles.length) }, (_, i) => [
    branch,
    role,
    branches[i],
    roles[i],
  ])
}

async function waits(page, open, sample, expectEqual, transitionOnly) {
  const { job, waiting, other, dependency, state, work } = sample
  const report = page.locator(`.report-open[data-id="${job.id}"]`)
  const detail = page.locator('.report-detail .task-facts')
  const chat = page.locator('.chat-progress .task-facts')
  const titles = new Map(state.orgs[0].roles.map((r) => [r.id, r.title]))
  const roles = [...titles.values()].sort((a, b) => b.length - a.length)
  const titlePattern = new RegExp(roles.map(RegExp.escape).join('|'), 'gu')
  const named = (value) => value.match(titlePattern) || []
  const checkStatus = statusChecks(expectEqual)
  const controls = {}
  const observations = []
  const active = {
    ...waiting,
    phase: 'review',
    turnId: 'review-turn',
    waitingFor: undefined,
    waitReason: undefined,
  }
  const ordinary = { ...other, phase: 'waiting', waitingFor: 'work', waitReason: 'capacity' }
  const ended = { ...dependency, end: Date.now() }
  const steps = job.steps
  const second = {
    ...waiting,
    branch: other.branch,
    key: 'second',
    workerId: 'writer2',
    instanceId: 'checker2',
    instanceNumber: 2,
  }
  const reverse = { ...waiting, branch: other.branch }
  const secondActive = { ...second, phase: 'review', waitingFor: undefined, waitReason: undefined }
  const upstream = { ...dependency, branch: waiting.branch, upstreamBranches: [reverse.branch] }
  const history = { ...ended, branch: '1.3', upstreamBranches: [reverse.branch] }
  const running = { ...other, key: 'work', branch: '1.3', actor: work.actor, role: work.role }
  const additional = state.orgs[0].roles.find(
    (r) => r.parent && ![work.actor, other.actor, waiting.actor].includes(r.id),
  )
  const another = { ...other, key: 'another', branch: '1.4', actor: additional.id, role: additional.title }
  const shared = { ...dependency, branch: '1.10', role: another.role, actor: another.actor }
  const multiple = {
    ...dependency,
    upstream: [work.role, another.role],
    upstreamBranches: [work.branch, another.branch],
  }
  const phases = {}
  const transitions = [
    ['review', [waiting], []],
    ['active', [active], []],
    ['upstream', [], [dependency]],
    // Replay the same review and sibling in order. First start the turn,
    // then end only the sibling wait, keeping the running turn unchanged.
    ['combined', [waiting], [dependency]],
    ['activeCombined', [active], [dependency]],
    ['activeEnded', [active], [ended]],
    ['activeParallel', [active, another], [dependency]],
  ]
  const scenarios = [
    ...transitions,
    ['ordinary', [ordinary], []],
    ['workingCombined', [running], [{ ...dependency, upstreamBranches: [running.branch] }]],
    ['parallel', [ordinary, running], []],
    ['parallelReordered', [running, ordinary], [history]],
    ['threeRoles', [another, waiting, ordinary], []],
    ['twoReviews', [second, waiting], []],
    ['twoReviewsBlocked', [waiting, second], [shared]],
    ['twoActiveReviews', [active, secondActive], [history]],
    ['mixedReviews', [secondActive, waiting], []],
    ['twoWorking', [running, other], []],
    [
      'twoQueued',
      [ordinary, { ...running, phase: 'waiting', waitingFor: 'work', waitReason: 'capacity' }],
      [],
    ],
    ['differentQueues', [waiting, ordinary], []],
    ['ended', [waiting], [ended]],
    ['endedOnly', [], [ended]],
    ['reverse', [reverse], [upstream]],
    ['mixed', [reverse], [history, upstream]],
    ['sharedUpstream', [waiting], [shared, dependency]],
    ['multipleSources', [waiting], [multiple]],
    ['reverseEnded', [reverse], [{ ...upstream, end: ended.end }]],
  ]
  for (const [scenario, live, dependencies] of transitionOnly ? transitions : scenarios) {
    job.live = live
    job.dependencyWaits = dependencies
    job.steps = live.includes(reverse) ? steps.map((x) => ({ ...x, branch: reverse.branch })) : steps
    if (scenario === 'endedOnly') job.steps = []
    if (scenario === 'multipleSources')
      job.steps = [...steps, { ...another, at: job.started, status: 'done', summary: '已导出索引' }]
    if (live.includes(second) || live.includes(secondActive)) {
      const target = { branch: other.branch, subject: other.actor }
      job.steps = [
        ...steps,
        { ...steps[0], ...target },
        {
          ...work,
          ...target,
          actor: other.actor,
          role: other.role,
          workerId: second.workerId,
          instanceId: second.workerId,
        },
      ]
    }
    const current = dependencies.filter((w) => !w.end)
    const past = dependencies.filter((w) => w.end)
    const primary = live.length === 1 ? live[0] : null
    const activeRoles = unique(live.map((x) => x.role))
    const expected = primary ? liveState(primary) : !live.length && current.length ? 'upstream' : 'running'
    // Only a unanimous phase can also describe the whole group. Queue targets
    // are part of the phase. Two waiting turns need not be waiting for the same thing.
    const states = unique(live.map(liveState))
    const common = live.length > 1 && states.length === 1 ? states[0] : undefined
    const key = sample.review + '/' + scenario
    for (const x of live) expectEqual(key + '/' + x.branch + '/actor', x.role, titles.get(x.actor))
    const verifyBundle = scenario === 'activeCombined'
    await open('office', state, verifyBundle)
    const summaries = {}
    async function capture(entry, root) {
      try {
        summaries[entry] = await readSummary(root, entry === 'office')
      } catch (error) {
        expectEqual(key + '/' + entry + '/summary', error.message, '可读取的主摘要')
      }
    }
    await capture('office', report)
    await report.press('Enter')
    assert.equal(await focusOn(page.locator('.report-back')), true)
    await capture('detail', detail)
    await checkDetails(detail, 'detail')
    await page.keyboard.press('Escape')
    assert.equal(await focusOn(report), true)
    await open('chat', state, verifyBundle)
    await capture('chat', chat)
    await checkDetails(chat, 'chat')
    await page.locator('.chat-progress > button[aria-expanded]').press('Enter')
    // An empty timeline has a placeholder instead of an event list.
    await page.locator('.chat-progress .progress-detail').waitFor()
    const events = page.locator('.chat-progress .key-events')
    const pending = events.locator('li[data-state="wait"], li[data-state="active"]')
    const timeline = await pending.evaluateAll((items) =>
      items.map((item) => [
        item.dataset.state,
        item.querySelector('span').innerText,
        item.querySelector('small').innerText,
      ]),
    )
    expectEqual(
      key + '/events',
      timeline
        .map(([status, title, branch]) => [branchIds(branch), named(fields(title)[0]), status])
        .sort(),
      [...live, ...current]
        .map((x) => [
          [x.branch],
          [x.role],
          x.phase === 'waiting' || current.includes(x) ? 'wait' : 'active',
        ])
        .sort(),
    )

    if (scenario === 'review' || scenario === 'upstream') controls[scenario] = summaries
    observations.push({ key, summaries, live, current, expected, common, activeRoles })
    phases[scenario] = summaries.detail?.phase
    if ((current.length && primary) || live.length > 1 || scenario === 'activeEnded')
      console.log(
        key,
        Object.fromEntries(
          Object.entries(summaries).map(([entry, { phase, fields }]) => [
            entry,
            { phase, values: fields.map((field) => field.value) },
          ]),
        ),
      )

    async function checkDetails(facts, entry) {
      if (live.length > 1 || (current.length && live.length)) {
        const rows = (await facts.locator('.facts-branches > div:visible').allInnerTexts()).map(fields)
        for (const x of live) {
          const row = rows.find(([id]) => branchIds(id)[0] === x.branch)
          assert.ok(row, key + '/' + entry + '/' + x.branch)
          checkStatus(key + '/' + entry + '/' + x.branch, row[1], liveState(x))
          expectEqual(key + '/' + entry + '/role', named(row[2]), [x.role])
        }
      }
      const blocking = current.length > 0 || live.some((x) => x.phase === 'waiting')
      const buttons = facts.locator('.facts-actions > button')
      const count = await buttons.count()
      expectEqual(key + '/' + entry + '/disclosures', count, blocking ? 2 : 1)
      if (count === 2) {
        const panel = await disclosure(facts, 0)
        const items = (await panel.locator(':scope > div:visible').allInnerTexts()).map(fields)
        const queued = live.filter((x) => x.phase === 'waiting')
        // Remove only the matching queue row. An incorrect dependency can
        // itself name the queued branch as its waiter and must stay visible.
        for (const x of queued) {
          const index = items.findIndex(
            ([id, owner]) => branchIds(id)[0] === x.branch && isDeepStrictEqual(named(owner), [x.role]),
          )
          assert.notEqual(index, -1, key + '/' + entry + '/queue/' + x.branch)
          const [item] = items.splice(index, 1)
          checkStatus(key + '/' + entry + '/queue', item[2], liveState(x))
        }
        const actual = items.flatMap(([id, owner, ...rest]) => {
          const sources = rest.join(' ')
          const waiter = branchIds(id)
          const responsible = named(owner)
          expectEqual(key + '/' + entry + '/waiter', [waiter.length, responsible.length], [1, 1])
          return waitEdges(waiter[0], responsible[0], branchIds(sources), named(sources))
        })
        const expected = current.flatMap((w) => waitEdges(w.branch, w.role, w.upstreamBranches, w.upstream))
        expectEqual(key + '/' + entry + '/dependencies', actual.sort(), expected.sort())
        if (entry === 'detail' && actual.length) console.log(key + '/dependencies', actual)
      }
      if (past.length) {
        const panel = await disclosure(facts, count - 1)
        const historyRows = (await panel.locator(':scope > div:visible').allInnerTexts()).map(fields)
        for (const w of past) {
          const records = historyRows.filter((row) => row[1] && branchIds(row[1])[0] === w.branch)
          expectEqual(
            key + '/' + entry + '/history/' + w.branch,
            records.map((row) => named(row[2]).sort()),
            [w.upstream.toSorted()],
          )
        }
      }
    }
  }
  for (const entry of ['office', 'detail', 'chat']) {
    const owner = fieldReader(entry, controls.review[entry], '当前岗位', waiting.role, expectEqual)
    const dependencyValue = fieldReader(
      entry,
      controls.upstream[entry],
      '依赖事项',
      dependency.upstream[0],
      expectEqual,
    )
    for (const { key, summaries, live, current, expected, common, activeRoles } of observations) {
      const label = key + '/' + entry
      const summary = summaries[entry]
      if (!summary) continue // capture already recorded the failure for this entry.
      checkStatus(label, summary.phase, expected, common)
      // All known active roles must remain visible, without including passive waiters.
      expectEqual(label + '/owner', unique(named(owner(summary, label))), activeRoles)
      const upstreamRoles = unique(named(dependencyValue(summary, label)))
      expectEqual(label + '/upstream', upstreamRoles, unique(current.flatMap((w) => w.upstream)))
    }
  }
  console.log('Wait controls', sample.review, phases)
}

async function visibleProgress(items, name, expectEqual) {
  // A sticky control can cover a row even when the row fits the scroll container.
  expectEqual(
    name + '/visible',
    await items.evaluateAll((items) =>
      items.every((item) => {
        const root = item.closest('.chat-progress')
        const bounds = root?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight }
        const header = root?.querySelector(':scope > button').getBoundingClientRect()
        const box = item.getBoundingClientRect()
        return (
          box.top >= Math.max(bounds.top, header?.bottom ?? 0) &&
          box.bottom <= bounds.bottom &&
          item.scrollWidth <= item.clientWidth + 1 &&
          Array.from(item.children).every((field) => {
            const rects = Array.from(field.getClientRects()).filter((r) => r.width && r.height)
            return (
              field.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
              rects.length > 0 &&
              rects.every(
                (r) =>
                  r.left >= 0 &&
                  r.right <= innerWidth &&
                  r.top >= 0 &&
                  r.bottom <= innerHeight &&
                  [0.1, 0.5, 0.9].every((f) =>
                    field.contains(document.elementFromPoint(r.left + r.width * f, r.top + r.height / 2)),
                  ),
              )
            )
          })
        )
      }),
    ),
    true,
  )
}

// Read only the visible progress summary. The tooltip, blocker panel and
// timeline already knew the reason before it was visible in the collapsed view.
async function liveProgress(page, open, { job, state, work, other, waiting, dependency }, expectEqual) {
  const progress = page.locator('.chat-progress')
  const toggle = progress.locator(':scope > button[aria-expanded]')
  const detail = progress.locator('.progress-detail')
  const summary = progress.locator('.progress-live')
  const since = job.started - 180000
  const running = {
    ...other,
    key: 'running',
    actor: work.actor,
    role: work.role,
    branch: work.branch,
    since,
    task: '生成两份文件',
  }
  const waits = [{ at: since, reason: 'directory' }]
  const queued = { ...other, phase: 'waiting', waitingFor: 'work', waitReason: 'directory', since, waits }
  const directory = '等项目目录释放'
  const executing = [running, '执行中', running.task]
  const delayed = [queued, directory]
  const steps = job.steps
  job.steps = []
  job.started = job.created = since
  async function check(name, turns) {
    job.live = turns.map(([turn]) => turn)
    await open('chat', state, name === 'directory')
    await progress.locator('.facts-line').waitFor()
    await checkCollapsed(name, turns)
  }
  async function checkCollapsed(name, turns) {
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(await detail.isVisible(), false)
    await fits(progress)
    const items = summary.locator(':scope > span:visible')
    // Read the displayed fields separately. Task text can contain the same
    // punctuation as the stage label, and its tooltip can outlive a change.
    const rows = await items.evaluateAll((items) =>
      items.map((item) => Array.from(item.children, (field) => field.innerText)),
    )
    console.log('Live progress', name, rows)
    const normalize = (value) => value.normalize('NFKC').replace(/\s+/gu, ' ').trim()
    const actual = rows.map(([owner, stage, ...rest]) => [
      normalize(owner),
      ...normalize(stage).split(/[()]/).filter(Boolean),
      ...rest.map(normalize),
    ])
    const expected = turns.map(([x, ...labels]) => [
      normalize([x.branch, x.role, x.instanceNumber && '#' + x.instanceNumber].filter(Boolean).join(' ')),
      ...labels.map(normalize),
    ])
    expectEqual(name, actual.sort(), expected.sort())
    await visibleProgress(items, name, expectEqual)
  }
  // The office preview and the opened report must identify the same live branches,
  // even when the scheduler lists the waiting turn first.
  for (const entry of [queued, other]) {
    job.live = [entry, running]
    await open('office', state)
    const report = page.locator(`.report-open[data-id="${job.id}"]`)
    const facts = page.locator('.report-detail .task-facts')
    for (const box of [report, facts]) {
      if (box === facts) await report.press('Enter')
      const live = box.locator('.progress-live')
      await live.waitFor()
      const rows = await live.locator(':scope > span').allInnerTexts()
      assert.equal(rows.length, 2)
      assert.ok(rows.some((r) => r.includes(work.role) && r.includes(running.task) && r.includes('执行中')))
      assert.ok(
        rows.some((r) => r.includes(other.role) && r.includes(entry === queued ? directory : other.task)),
      )
      assert.equal((await box.innerText()).includes(directory), entry === queued)
    }
  }
  await check('directory', [executing, delayed])
  // The next poll starts this same turn. Its wait remains in history only.
  const resumed = { ...other, task: '校对索引并导出', since: Date.now(), waits }
  job.live = [running, resumed]
  state.seq++
  await progress
    .locator('.facts-branches > div')
    .filter({ hasText: other.role })
    .filter({ hasText: '执行中' })
    .waitFor()
  await checkCollapsed('released', [executing, [resumed, '执行中', resumed.task]])
  assert.ok(!(await progress.innerText()).includes(directory))
  assert.ok(!(await toggle.getAttribute('title'))?.includes(directory))
  await toggle.click()
  await detail.getByRole('button', { name: '分支时间线' }).click()
  const history = detail.locator('.lane-row[data-wait=true]').filter({ hasText: directory })
  assert.ok((await text(history)).includes(other.role))
  await toggle.click()
  await checkCollapsed('released/closed', [executing, [resumed, '执行中', resumed.task]])
  const viewport = page.viewportSize()
  if (viewport.width === 390 && (await page.evaluate(() => !document.documentElement.style.zoom)))
    await page.setViewportSize({ width: 390, height: 710 })
  await check('reordered', [delayed, executing])
  await toggle.click()
  await detail.getByRole('button', { name: '分支时间线' }).click()
  await detail.locator('.lane-list').waitFor()
  await toggle.click()
  await checkCollapsed('reordered/closed', [delayed, executing])
  await page.setViewportSize(viewport)
  const swapped = [
    [{ ...running, phase: 'waiting', waitingFor: 'work', waitReason: 'directory', waits }, directory],
    [other, '执行中', other.task],
  ]
  await check('swapped', swapped)
  async function inspectWait(turns, name) {
    await toggle.press('Enter')
    await detail.getByRole('button', { name: '分支时间线' }).click()
    const row = await text(history)
    assert.ok(row.includes(running.role))
    assert.deepEqual(branchIds(row), [running.branch])
    await progress.evaluate((el) => (el.scrollTop = el.scrollHeight))
    await toggle.press('Space')
    assert.equal(await focusOn(toggle), true)
    await checkCollapsed(name, turns)
  }
  await inspectWait(swapped, 'swapped/closed')
  const restarted = { ...running, since: Date.now(), waits, task: '比对归档签名' }
  job.live = [other, restarted]
  state.seq++
  await summary.getByText(restarted.task, { exact: true }).waitFor()
  const released = [
    [other, '执行中', other.task],
    [restarted, '执行中', restarted.task],
  ]
  await checkCollapsed('swapped/released', released)
  await inspectWait(released, 'swapped/released/closed')
  assert.ok(!(await progress.innerText()).includes(directory))
  assert.ok(!(await toggle.getAttribute('title'))?.includes(directory))
  const revision = { ...running, attempt: 2, task: '核对（样本） ·  修改\n摘要' }
  await check('retry', [[revision, '返工中', '核对（样本） · 修改 摘要'], delayed])
  await check('missingTask', [[{ ...running, task: undefined }, '执行中'], delayed])
  for (const waitReason of [undefined, 'unrecognized'])
    await check('unknown/' + waitReason, [executing, [{ ...queued, waitReason }, '等待执行', '原因待核实']])
  job.steps = steps
  await check('review', [[waiting, '等待复核', '等岗位空闲'], delayed])
  await check('reviewDirectory', [
    [{ ...waiting, waitReason: 'directory' }, '等待复核', directory],
    [other, '执行中', other.task],
  ])
  const review = { ...waiting, phase: 'review', waitingFor: undefined, waitReason: undefined }
  job.dependencyWaits = [{ ...dependency, branch: '1.3', role: work.role, actor: work.actor }]
  state.settings = { ...state.settings, showTaskUsage: true }
  const reviewing = [[review, '复核中', review.task], delayed]
  await check('reviewing', reviewing)
  const upstream = progress.locator('.facts-line > span').filter({ hasText: dependency.upstream[0] })
  assert.deepEqual(branchIds(await text(upstream)), ['1.3', work.branch])
  // https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/
  await toggle.focus()
  for (const key of ['Enter', 'Space']) {
    for (const expanded of [true, false]) {
      await page.keyboard.press(key)
      await detail.waitFor({ state: expanded ? 'visible' : 'hidden' })
      assert.equal(await toggle.getAttribute('aria-expanded'), String(expanded))
      assert.equal(await focusOn(toggle), true)
      if (expanded) {
        await detail.getByRole('button', { name: '分支时间线' }).click()
        await detail.locator('.lane-list').waitFor()
        await toggle.focus()
      } else await checkCollapsed('reviewing/' + key, reviewing)
    }
  }
}

// Use the existing branch timeline as an independent rendering of a closed
// instance interval. Changing the wording there and in the summary is fine.
async function instanceProgress(page, open, { state, job, work, other }, expectEqual) {
  const chat = page.locator('.chat-progress')
  const toggle = chat.locator(':scope > button[aria-expanded]')
  const report = page.locator(`.report-open[data-id="${job.id}"]`)
  const detail = page.locator('.report-detail .task-facts')
  const { actor, role } = work
  const created = job.started - 60000
  const at = created + 1000
  job.started = job.created = created
  job.steps = []
  const a = { id: 'list', number: 7, branch: work.branch, actor, role, task: '生成清单', created }
  const b = { ...a, id: 'index', number: 3, branch: other.branch, task: '校对索引' }
  const turn = (x) => ({
    ...other,
    actor,
    role,
    key: x.id,
    instanceId: x.id,
    instanceNumber: x.number,
    branch: x.branch,
    task: x.task,
    since: at + 5000,
  })
  const queued = (x) => ({ ...x, status: 'queued', capacityWaitSince: at })
  const released = (x) => ({ ...x, status: 'running', capacityWaits: [{ at, end: at + 5000 }] })
  const normalize = (s) => s.normalize('NFKC').replace(/\s+/gu, '')
  const owner = (x) => x.branch + ' ' + role + ' #' + x.number
  const lanes = chat.locator('.lane-row[data-wait=true] > span')
  const timeline = chat.getByRole('button', { name: '分支时间线' })
  job.live = [turn(a)]
  job.instances = [released(a)]
  await open('chat', state, true)
  const active = await text(chat.locator('.facts-line [role=status]'))
  statusChecks(expectEqual)('instance/work', active, 'work')
  await toggle.click()
  await timeline.click()
  const cause = await text(lanes.locator('small'))
  assert.notEqual(cause, active)
  console.log('Instance reference', { active, cause })

  async function checkRows(root, key, workers, waiter) {
    const items = root.locator('.progress-live > span')
    const rows = await items.evaluateAll((els) =>
      els.map((el) => Array.from(el.children, (f) => f.innerText)),
    )
    const expected = workers.map((worker) => [owner(worker), active, worker.task])
    if (waiter) expected.push([owner(waiter), cause, waiter.task])
    const sorted = (list) => list.map((row) => row.map(normalize)).sort()
    expectEqual(key, sorted(rows), sorted(expected))
    return items
  }

  async function check(root, name, worker, waiter) {
    const key = 'instance/' + name
    if (root === chat) {
      await chat.locator('.facts-line').waitFor()
      expectEqual(key + '/collapsed', await toggle.getAttribute('aria-expanded'), 'false')
      // Sample the straight edges, clear of the rounded corners at 125%.
      expectEqual(key + '/toggle', await exposed(toggle, 12), true)
    } else {
      await root.waitFor()
      // The office list follows the composer. Scroll the page, not the fields.
      await root.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    }
    const items = await checkRows(root, key, worker ? [worker] : [], waiter)
    await visibleProgress(items, key, expectEqual)
    const branches = (await root.locator('.facts-branches > div').allInnerTexts()).map(fields)
    if (worker && waiter && root !== report) {
      expectEqual(
        key + '/branches',
        branches.map(([id, stage, name]) => [branchIds(id), normalize(stage), normalize(name)]).sort(),
        [
          [worker, active],
          [waiter, cause],
        ]
          .map(([x, stage]) => [[x.branch], normalize(stage), normalize(role + '#' + x.number)])
          .sort(),
      )
    }
    if (!waiter) {
      const status = await root.locator('.facts-line [role=status], .report-state').allInnerTexts()
      const labels = [...status, ...branches.map((row) => row[1])].map(normalize)
      expectEqual(key + '/stale', labels.includes(normalize(cause)), false)
    }
  }

  for (const [name, x, y] of [
    ['initial', a, b],
    ['reordered', a, { ...b, task: '校对索引并逐项比对不同批次导出记录中的长文件名和修改时间' }],
    ['swapped', b, a],
  ]) {
    const start = () => {
      job.live = [turn(x)]
      job.instances = [{ ...x, status: 'running' }, queued(y)]
      if (name !== 'initial') job.instances.reverse()
    }
    const resumed = { ...y, task: y.task + '（续）' }
    function resume() {
      job.instances = [released(y), { ...x, status: 'done', ended: at + 5000 }]
      job.live = [turn(resumed)]
      state.seq++
    }
    start()
    await open('office', state, name === 'initial')
    await check(report, name + '/list', x, y)
    await report.press('Enter')
    await check(detail, name + '/detail', x, y)
    if (name === 'initial') {
      resume()
      await detail.getByText(resumed.task, { exact: true }).waitFor()
      await check(detail, 'released/detail', resumed)
      await page.keyboard.press('Escape')
      expectEqual('instance/back', await focusOn(report), true)
      await check(report, 'released/list', resumed)
    }
    start()
    await open('chat', state)
    await check(chat, name, x, y)
    await toggle.press('Enter')
    const waiting = chat.locator('.key-events li[data-state=wait]')
    await chat.locator('.key-events').waitFor()
    const events = await waiting.evaluateAll((items) =>
      items.map((item) => [item.querySelector('span').innerText, item.querySelector('time').innerText]),
    )
    expectEqual(
      name + '/event',
      events.map(([title, note]) => [branchIds(title), normalize(fields(title)[0]), normalize(note)]),
      [[[y.branch], normalize(role + '#' + y.number), normalize(cause)]],
    )
    await timeline.click()
    await chat.evaluate((el) => (el.scrollTop = el.scrollHeight))
    expectEqual(name + '/scrolled', await chat.evaluate((el) => el.scrollTop > 0), true)
    await toggle.press('Space')
    expectEqual(name + '/focus', await focusOn(toggle), true)
    await check(chat, name + '/closed', x, y)
    resume()
    await chat.locator('.progress-live').getByText(resumed.task, { exact: true }).waitFor()
    await check(chat, name + '/released', resumed)
    await toggle.click()
    await chat.locator('.key-events').waitFor()
    expectEqual(name + '/ended', await waiting.count(), 0)
    await timeline.click()
    await chat.locator('.lane-list').waitFor()
    expectEqual(name + '/history', (await lanes.allInnerTexts()).map(normalize), [
      normalize(y.branch + ' · ' + role + ' #' + y.number + cause),
    ])
    await toggle.click()
    await check(chat, name + '/historyClosed', resumed)
  }

  // Poll without remounting the branch timeline. Use A's advancing clock
  // as a witness that a stale B wait had a chance to tick.
  const list = chat.locator('.lane-list')
  const execution = chat.locator('.lane-row[data-wait=false] time').first()
  const readLanes = async () => {
    const rows = await list.locator('.lane-row').evaluateAll((els) =>
      els.map((el) => {
        const title = el.querySelector('span')
        const note = title.querySelector('small')
        return [
          el.dataset.wait,
          title.innerText.slice(0, -note.innerText.length),
          note.innerText,
          el.querySelector('time').innerText,
        ]
      }),
    )
    return rows.map(([wait, label, note, time]) => [wait, normalize(label), normalize(note), time])
  }
  const secondsOf = (row) => {
    const duration = normalize(row?.[3] ?? '').match(/(\d+)(秒|ms)$/u)
    return duration ? Number(duration[1]) / (duration[2] === 'ms' ? 1000 : 1) : NaN
  }
  const label = (x) => normalize(x.branch + ' · ' + x.role + ' #' + x.number)
  const elapsed = (rows) => secondsOf(rows.find(([wait, id]) => wait === 'false' && id === label(a)))
  // End timestamps and rounded durations can change on different frames.
  // Only the independent worker can decide when to sample, never the wait under test.
  async function afterTick(before, read) {
    const deadline = performance.now() + 4500
    let after
    do {
      await delay(100)
      after = await read()
    } while (elapsed(after) === elapsed(before) && performance.now() < deadline)
    return after
  }
  const sample = (x, end, seconds) => [
    'false',
    label(x),
    active,
    '10:00:00 – ' + end + ' · ' + seconds + ' 秒',
  ]
  const initial = [sample(a, '10:01:03', 63)]
  const unchanged = sample(a, '10:01:04', 63)
  const tick = [sample(a, '10:01:04', 64)]
  const frames = [[unchanged], [sample(b, '10:01:04', 64), unchanged], tick]
  expectEqual('instance/clock/rounded', await afterTick(initial, () => frames.shift()), tick)
  const again = { ...released(b), status: 'queued', capacityWaitSince: at + 10000 }
  const marker = chat.locator('.progress-live')
  job.live = [turn(a)]
  job.instances = []
  await open('chat', state)
  await toggle.press('Enter')
  await timeline.click()
  await execution.waitFor()
  const action = (await readLanes())[0][2]
  const history = [5]
  for (const [name, instance, past, current, executing] of [
    ['early', { ...queued(b), capacityWaitSince: created - 1 }, []],
    ['boundary', { ...queued(b), capacityWaitSince: created }, [], true],
    ['paused', { ...queued(b), status: 'paused' }, []],
    ['pausedWithHistory', { ...again, status: 'paused' }, history],
    ['again', again, history, true],
    ['canceled', { ...queued(b), status: 'canceled' }, []],
    ['canceledWithHistory', { ...again, status: 'canceled' }, history],
    ['overlap', queued(b), [], false, true],
    ['closed', again, history, false, true],
    ['ordinary', { ...again, capacityWaitSince: undefined }, history],
    ['invalid', { ...again, capacityWaitSince: 'unknown' }, history],
    ['future', { ...again, capacityWaitSince: Date.now() + 600000 }, history],
    ['released', released(b), history, false, true],
    ['staleStart', { ...again, capacityWaitSince: at }, history],
    ['stopping', { ...again, status: 'stopping' }, history],
    ['ended', { ...again, ended: at + 16000 }, history],
    [
      'legacy',
      { ...b, status: 'done', queuedForCapacity: true, started: created + 5000, ended: created + 9000 },
      history,
    ],
  ]) {
    const task = '更新清单 ' + name
    job.live = [{ ...turn(a), task }]
    if (executing) job.live.unshift(turn(b))
    job.instances = name === 'boundary' ? [instance, { ...instance }] : [instance]
    state.seq++
    await marker.getByText(task, { exact: true }).waitFor()
    const key = 'instance/clock/' + name
    await checkRows(chat, key + '/summary', [{ ...a, task }, ...(executing ? [b] : [])], current && b)
    await list.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await visibleProgress(list.locator('.lane-row'), key, expectEqual)
    const before = await readLanes()
    const after = await afterTick(before, readLanes)
    expectEqual(key + '/execution', elapsed(after) > elapsed(before), true)
    const clocks = []
    const expected = [a, ...(executing ? [b] : [])].map((x) => ['false', label(x), action])
    for (let i = 0; i < past.length + Number(!!current); i++)
      expected.push(['true', label(b), normalize(cause)])
    for (const rows of [before, after]) {
      expectEqual(key + '/rows', rows.map((row) => row.slice(0, 3)).sort(), expected.sort())
      // Both clocks use the same tick. Their start times differ by whole seconds.
      const waits = [...past]
      if (current) waits.push(elapsed(rows) + (turn(a).since - instance.capacityWaitSince) / 1000)
      const seconds = rows
        .filter(([wait]) => wait === 'true')
        .map(secondsOf)
        .sort((a, b) => a - b)
      clocks.push(seconds)
      expectEqual(key + '/seconds', seconds, waits)
    }
    if (current) expectEqual(key + '/advancing', clocks[1].at(-1) > clocks[0].at(-1), true)
    console.log('Instance clock', name, [elapsed(before), elapsed(after)], clocks)
  }

  job.live = []
  job.instances = [queued(b)]
  await open('chat', state)
  await check(chat, 'queueOnly', null, b)
  job.live = [turn(a)]
  for (const [name, instance] of [
    ['ordinary', { ...queued(b), capacityWaitSince: undefined }],
    ['invalid', { ...queued(b), capacityWaitSince: 'unknown' }],
    ['beforeCreation', { ...queued(b), capacityWaitSince: created - 1 }],
    ['future', { ...queued(b), capacityWaitSince: Date.now() + 600000 }],
    ['paused', { ...queued(b), status: 'paused' }],
    ['canceled', { ...queued(b), status: 'canceled' }],
    ['ended', { ...queued(b), ended: at + 5000 }],
    ['overlap', queued(a)],
  ]) {
    job.instances = [instance]
    await open('chat', state)
    await check(chat, name, a)
  }
  job.instances = [queued(b)]
  for (const status of ['canceled', 'done']) {
    job.status = status
    await open('chat', state)
    await check(chat, status + '/job')
  }
}

// Measure before Playwright can reveal a button below the sticky header.
async function exposed(locator, inset = 5) {
  return locator.evaluate((el, inset) => {
    const box = el.getBoundingClientRect()
    return (
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      box.width > 0 &&
      box.height > 0 &&
      [box.top + 1, box.bottom - 1].every((y) =>
        [box.left + inset, box.right - inset].every((x) => el.contains(document.elementFromPoint(x, y))),
      )
    )
  }, inset)
}

function seedConversation(job, other) {
  job.dialogue = Array.from({ length: 12 }, (_, i) => ({
    id: 'earlier-' + i,
    actor: other.actor,
    role: other.role,
    kind: 'message',
    status: 'answered',
    text: '第 ' + (i + 1) + ' 份档案校对情况如何？',
    reply: '已核对文件名，等待字段检查。',
    at: job.started + i,
  }))
}

async function taskOriginal(page, open, { state, job, other }, expectEqual) {
  const progress = page.locator('.chat-progress')
  const toggle = progress.locator(':scope > button')
  const status = progress.locator('.facts-line [role=status]')
  const meter = progress.locator('.task-meter > button')
  const trigger = progress.getByRole('button', { name: '查看原文' })
  const dialog = page.getByRole('dialog', { name: '任务原文' })
  const close = dialog.getByRole('button', { name: '收起原文' })
  const original = dialog.locator('p')
  const feed = page.locator('.chat-feed')
  const message = feed.locator('[data-response="' + job.id + ':goal"]')
  const goal =
    '对照原始清单，核对交付文件和字段。\n' +
    '保留换行与  空格，检查所有归档记录并标注异常。'.repeat(24) +
    '\n' +
    'abc123'.repeat(26) +
    '。末尾'
  state.settings = { ...state.settings, showTaskUsage: true }
  job.steps = []
  job.live = [{ ...other, phase: 'accept', task: goal }]
  delete job.shortTitle
  await open('chat', state)
  await status.waitFor()
  const reference = (await progress.boundingBox()).height
  // Allow the actions to wrap onto a separate row on a longer topic.
  const extraRow = (await progress.locator('.facts-actions').boundingBox()).height

  async function collapsed(phase, usage) {
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(await text(status), phase)
    assert.equal(await meter.isVisible(), usage)
    const height = (await progress.boundingBox()).height
    const available = (await feed.boundingBox()).height
    console.log('Task original', phase, { height, available, reference })
    expectEqual(phase + '/compact', height <= reference + extraRow + 1, true)
    expectEqual(phase + '/status', await exposed(status), true)
    expectEqual(phase + '/message', await exposed(feed), true)
    const normalized = (s) => s.replace(/\s+/gu, ' ').trim()
    expectEqual(
      phase + '/preview',
      normalized(await progress.innerText()).includes(normalized(job.goal)),
      false,
    )
    assert.equal(await message.textContent(), job.goal)
    await fits(progress)
    assert.equal(await trigger.count(), 1)
    assert.equal(await exposed(trigger), true)
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
    assert.equal(await dialog.isVisible(), false)
    if (usage) assert.equal(await exposed(meter), true)
  }
  async function verifyOriginal() {
    await original.waitFor()
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
    const id = await dialog.getAttribute('id')
    assert.ok(id)
    assert.equal(await trigger.getAttribute('aria-controls'), id)
    assert.equal(await original.textContent(), job.goal)
    await fits(original)
    assert.equal(await exposed(close), true)
    assert.equal(await exposed(original), true)
  }
  async function waitForClose() {
    // Native hiding can precede React's toggle handler. Neither signal alone is sufficient.
    await Promise.all([
      dialog.waitFor({ state: 'hidden' }),
      progress.locator('.facts-original').waitFor({ state: 'hidden' }),
      trigger.and(page.locator('[aria-expanded="false"]')).waitFor(),
    ])
    assert.equal(await focusOn(trigger), true)
  }
  async function readEnd() {
    assert.equal(await focusOn(close), true)
    await page.keyboard.press('Tab')
    assert.ok(await original.evaluate((el) => el === document.activeElement))
    await page.keyboard.press('End')
    await page.waitForFunction(() => {
      const el = document.activeElement
      return el.scrollHeight - el.scrollTop - el.clientHeight <= 1
    })
  }
  async function lastVisible() {
    return original.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const r = Array.from(range.getClientRects()).at(-1)
      return (
        el === document.activeElement &&
        r?.width > 0 &&
        el.contains(document.elementFromPoint(r.right - 1, r.top + r.height / 2))
      )
    })
  }
  job.goal = goal
  // Exercise a scrolled conversation even when every copy of the long
  // instruction is folded. Keep the scroll and focus assertions below.
  seedConversation(job, other)
  await open('chat', state, true)
  await collapsed('项目验收', true)
  assert.ok(!(await feed.innerText()).includes('abc123'.repeat(10)))
  const position = await feed.evaluate((el) => {
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 3
    return el.scrollTop
  })
  assert.ok(position > 0)
  await trigger.press('Enter')
  await verifyOriginal()
  await readEnd()
  // Poll while reading the last line. Updating the short title, meter and
  // phase must not replace the text, close the panel or reset either reader.
  job.shortTitle = '核对归档清单'
  job.live = [{ ...other, phase: 'review', task: undefined }]
  state.settings.showTaskUsage = false
  state.seq++
  await status.filter({ hasText: '复核中' }).waitFor()
  await verifyOriginal()
  assert.ok(await lastVisible())
  await page.keyboard.press('Escape')
  await waitForClose()
  await collapsed('复核中', false)
  assert.equal(await text(progress.locator('.facts-topic > strong')), job.shortTitle)
  await trigger.press('Space')
  await verifyOriginal()
  assert.equal(await original.evaluate((el) => el.scrollTop), 0)
  await page.keyboard.press('Enter')
  await waitForClose()
  assert.equal(await feed.evaluate((el) => el.scrollTop), position)

  state.settings.showTaskUsage = true
  job.pendingUsage = [{ phase: 'review', role: other.role, tokens: 123456, at: Date.now() }]
  state.seq++
  await meter.waitFor()
  assert.equal(await text(meter), '123,456 tokens')
  await collapsed('复核中', true)
  await meter.press('Enter')
  await progress.locator('.meter-panel').waitFor()
  await page.keyboard.press('Escape')
  await progress.locator('.meter-panel').waitFor({ state: 'hidden' })
  assert.equal(await feed.evaluate((el) => el.scrollTop), position)
  state.settings.showTaskUsage = false
  delete job.pendingUsage
  job.live = []
  job.status = 'done'
  job.ended = Date.now()
  job.goal = '旧任务\n' + '长记录'.repeat(2000) + '\n保留末尾。'
  job.shortTitle = '过长的旧标题'.repeat(100)
  await open('chat', state)
  await collapsed('已完成', false)
  for (const deferred of [false, true]) {
    await trigger.click()
    await verifyOriginal()
    await readEnd()
    assert.ok(await original.evaluate((el) => el.scrollTop > 0))
    assert.ok(await lastVisible())
    // Delay only this popover's close notification, never the assertions or native hide.
    const replay =
      deferred &&
      (await dialog.evaluateHandle((panel) => {
        const result = { sent: false }
        function capture(event) {
          if (event.target !== panel || event.newState !== 'closed') return
          document.removeEventListener('toggle', capture, true)
          event.stopImmediatePropagation()
          setTimeout(() => {
            panel.dispatchEvent(new ToggleEvent('toggle', event))
            result.sent = true
          }, 250)
        }
        document.addEventListener('toggle', capture, true)
        return result
      }))
    await close.click()
    await waitForClose()
    await collapsed('已完成', false)
    if (replay) {
      await page.waitForFunction((result) => result.sent, replay)
      await replay.dispose()
    }
  }
}

async function timelinePages(page, open, { job, state, work, other }, expectEqual) {
  const start = job.started - 80000
  job.created = job.started = start
  job.steps = Array.from({ length: 71 }, (_, i) => ({
    phase: 'dispatch',
    status: 'done',
    actor: work.actor,
    role: work.role,
    branch: i === 24 ? '1.2.3.4.5.6.25' : '1.' + (i + 1),
    startedAt: start + i * 1000,
    at: start + i * 1000 + 900,
    route: i < 10 ? [other.role, work.role] : undefined,
  }))
  await open('chat', state, true)
  const progress = page.locator('.chat-progress')
  await progress.locator(':scope > button').press('Enter')
  const body = progress.locator('.time-body')
  const nav = body.locator('.time-pages')
  const button = (name) => nav.getByRole('button', { name, exact: true })
  async function check(view, action, branch) {
    const first = body.locator(view === '关键时间线' ? '.key-events li' : '.lane-row').first()

    const label = view + '/' + action
    expectEqual(label + '/branch', branchIds(await text(first)), [branch])
    // Check before click() can scroll a clipped second line into view.
    const clipped = await nav.evaluate((bar) => {
      const bounds = bar.getBoundingClientRect()
      const outer = bar.closest('.chat-progress')
      const top = outer.querySelector(':scope > button').getBoundingClientRect().bottom
      const bottom = outer.getBoundingClientRect().bottom
      return [...bar.children]
        .filter((el) => {
          const r = el.getBoundingClientRect()
          return (
            !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
            r.top < Math.max(bounds.top, top) - 1 ||
            r.bottom > Math.min(bounds.bottom, bottom) + 1 ||
            r.left < bounds.left - 1 ||
            r.right > bounds.right + 1 ||
            !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
          )
        })
        .map((el) => el.innerText)
    })
    expectEqual(label + '/pager', clipped, [])
    // A row can exist on the right page but sit behind the sticky pager.
    const visible = await first.evaluate((row) => {
      const body = row.closest('.time-body')
      const pager = body.querySelector('.time-pages').getBoundingClientRect()
      const box = row.getBoundingClientRect()
      const outer = row.closest('.chat-progress').getBoundingClientRect()
      const bottom = Math.min(body.getBoundingClientRect().bottom, outer.bottom, innerHeight)
      if (box.top < pager.bottom - 1 || box.bottom > bottom + 1) return false
      // Transparent text can still receive pointer events. Include nested
      // branch and stage labels, and check each line after wrapping.
      const nodes = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      const range = document.createRange()
      let seen = false
      while (nodes.nextNode()) {
        const node = nodes.currentNode
        if (!node.textContent.trim()) continue
        const field = node.parentElement
        if (!field.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
        range.selectNodeContents(node)
        const lines = [...range.getClientRects()].filter((r) => r.width && r.height)
        if (
          !lines.length ||
          lines.some(
            (r) =>
              r.left < Math.max(box.left, outer.left) - 1 ||
              r.right > Math.min(box.right, outer.right) + 1 ||
              r.top < pager.bottom - 1 ||
              r.bottom > bottom + 1 ||
              !field.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
          )
        )
          return false
        seen = true
      }
      return seen
    })
    expectEqual(label + '/visible', visible, true)
  }
  for (const view of ['关键时间线', '分支时间线']) {
    if (view === '分支时间线') await progress.getByRole('button', { name: view }).click()
    await nav.waitFor()
    await progress.evaluate((el) => (el.scrollTop = el.scrollHeight))
    await check(view, 'initial', '1.49')
    const chain = body.locator('.trial')
    for (const [name, branch, key] of [
      ['上一页', '1.2.3.4.5.6.25', 'Enter'],
      ['最早', '1.1'],
      ['下一页', '1.2.3.4.5.6.25', 'Space'],
      ['最新', '1.49'],
    ]) {
      if (name === '最早') {
        await chain.locator('summary').click()
        await progress.evaluate((el) => (el.scrollTop = el.scrollHeight))
      }
      const control = button(name)
      if (key) await control.focus()
      const outerOffset = await progress.evaluate((el) => el.scrollTop)
      const offset = await body.evaluate((el) => {
        el.scrollTop = el.scrollHeight
        return el.scrollTop
      })
      assert.ok(offset > 0)
      if (name === '最早') {
        // A background refresh or scale change must not jump back to the top.
        if (view === '关键时间线') {
          const last = job.steps.at(-1)
          job.steps.push({ ...last, branch: '1.72', startedAt: last.at, at: last.at + 900 })
          state.seq++
          await nav.filter({ hasText: /\b72\b/ }).waitFor()
        } else {
          const scale = nav.locator('button[aria-pressed]')
          await scale.click()
          assert.equal(await scale.getAttribute('aria-pressed'), 'true')
        }
        expectEqual(view + '/outer', await progress.evaluate((el) => el.scrollTop), outerOffset)
        expectEqual(view + '/retained', await body.evaluate((el) => el.scrollTop), offset)
      }
      if (key) await page.keyboard.press(key)
      else await control.click()
      await check(view, name, branch)
      expectEqual(view + '/' + name + '/chain', await chain.evaluate((el) => el.open), name !== '上一页')
      if (key) expectEqual(view + '/' + key + '/focus', await focusOn(control), true)
    }
  }
  // A pager can be reachable even when its rows are outside the outer
  // viewport. Do not let locator.click() reveal the timeline on our behalf.
  const feed = page.locator('.chat-feed')
  const steps = job.steps.slice(0, 71)
  const longGoal = '核对导出清单和记录。'.repeat(85)
  for (const [count, usage, offset] of [
    [71, false, 0],
    [71, true, 0],
    [49, true, 32],
  ]) {
    job.steps = steps.slice(0, count)
    if (usage) job.goal = longGoal
    const owner = state.orgs[0].roles.find((r) => !r.parent)
    seedConversation(job, { actor: owner.id, role: owner.title })
    state.settings = { ...state.settings, showTaskUsage: usage }
    for (const view of ['关键时间线', '分支时间线']) {
      await open('chat', state)
      await progress.locator(':scope > button').press('Enter')
      if (view === '分支时间线') await progress.getByRole('button', { name: view }).click()
      const chain = body.locator('.trial')
      await chain.locator('summary').click()
      const position = await feed.evaluate((el) => {
        el.scrollTop = (el.scrollHeight - el.clientHeight) / 3
        return el.scrollTop
      })
      assert.ok(position > 0)
      await progress.evaluate((el, top) => (el.scrollTop = top), offset)
      assert.ok(
        await body.evaluate((el) => {
          el.scrollTop = el.scrollHeight
          return el.scrollTop > 0
        }),
      )
      // On a one-row final page the expanded command chain can fill the
      // viewport. Scroll only enough to uncover the pager, leaving rows below it.
      const outer = await nav.evaluate((bar) => {
        const panel = bar.closest('.chat-progress')
        const deficit = bar.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom
        if (deficit > 0) panel.scrollTop += Math.ceil(deficit / panel.currentCSSZoom)
        return panel.scrollTop
      })
      assert.equal(await progress.evaluate((el) => el.scrollTop), outer)
      const label = view + '/direct/' + count + '/' + usage
      for (const [name, branch, key] of [
        ['上一页', '1.2.3.4.5.6.25'],
        ['上一页', '1.1', 'Enter'],
        ['下一页', '1.2.3.4.5.6.25'],
      ]) {
        const control = button(name)
        assert.ok(await exposed(control), label + '/' + name)
        if (key) {
          assert.equal(await focusOn(control), true)
          await page.keyboard.press(key)
        } else {
          const r = await control.boundingBox()
          await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
        }
        await check(view, label + '/' + (key || name), branch)
        assert.equal(await chain.evaluate((el) => el.open), true)
        assert.equal(await feed.evaluate((el) => el.scrollTop), position)
      }
      await progress.locator(':scope > button').press('Space')
      assert.equal(await progress.evaluate((el) => el.scrollTop), 0)
      assert.equal(await feed.evaluate((el) => el.scrollTop), position)
    }
  }
}

// A second delivery of the same role must stand on its own worker, files
// and review instance, even if it was recorded before the invalid one.
function controlDelivery(steps, check) {
  const [plan, work, review] = structuredClone([...steps, check])
  for (const step of [plan, work, review]) step.branch = '1.3'
  work.workerId = work.instanceId = review.workerId = review.reviewOf = 'writer3'
  review.instanceId = 'checker3'
  work.instanceNumber = review.instanceNumber = 2
  work.summary = '生成统计表'
  work.published = [{ path: 'table.txt', digest: '8'.repeat(64), mode: 420 }]
  work.evidence.source = 'table.txt'
  review.reviewedFiles = structuredClone(work.published)
  review.checks.verified = '统计表行数一致'
  return [plan, work, review]
}

async function archives(page, open, sample, expectEqual) {
  const { job, state, work, check, other } = sample
  const report = page.locator(`.report-open[data-id="${job.id}"]`)
  const facts = page.locator('.report-detail .task-facts')
  const before = structuredClone(job.steps)
  const control = controlDelivery(before, check)
  const failed = { ...other, status: 'failed', error: '索引校对出错' }
  const checkStatus = statusChecks(expectEqual)
  const results = new Set()
  const expired = () => job.steps.push({ ...work, attempt: 2, at: Date.now() })
  const wrongFile = (r) => (r.reviewedFiles[0].digest = '3'.repeat(64))
  const wrongMode = (r) => (r.reviewedFiles[1].mode = 493)
  // "partial" may be shown for inspection but cannot approve a delivery.
  const cases = [
    ['valid', 'valid', () => {}],
    [
      'resumed',
      'valid',
      () => {
        job.restart = { steps: job.steps.splice(0, before.length) }
      },
    ],
    ['ordered', 'valid', (r) => r.reviewedFiles.reverse()],
    ['absent', 'excluded', () => job.steps.pop()],
    ['digest', 'excluded', wrongFile],
    ['mode', 'excluded', wrongMode],
    ['old', 'excluded', expired],
    ['missing', 'partial', (r) => delete r.checks.verified],
    ['instance', 'excluded', (r) => (r.reviewOf = 'other-worker')],
    ['coverage', 'partial', (r) => delete r.coverage.entry.evidence],
    [
      'old-digest',
      'excluded',
      (r) => {
        wrongFile(r)
        expired()
      },
    ],
    [
      'mode-missing',
      'excluded',
      (r) => {
        wrongMode(r)
        delete r.checks.verified
      },
    ],
    [
      'corrected',
      'valid',
      (r) => {
        wrongFile(r)
        expired()
        job.steps.push({ ...check, attempt: 2, at: Date.now() })
      },
    ],
  ]
  for (const [kind, expected, modify] of cases) {
    for (const mixed of [false, true]) await exercise(kind, expected, modify, mixed)
  }
  console.log('Branch review controls', job.review, [...results])

  async function exercise(kind, expected, modify, mixed) {
    const r = structuredClone(check)
    delete job.restart
    job.steps = [...structuredClone(before), r]
    if (kind === 'valid') {
      job.steps.find((x) => x.phase === 'work').research = [
        { url: 'https://example.org/format', scope: 'v2', finding: '核对导出格式的版本差异' },
      ]
    }
    modify(r)
    const target = [...(job.restart?.steps || []), ...job.steps].findLast((x) => x.phase === 'work')
    // Keep the original two-branch positives and vary sibling order on mixed cases.
    if (mixed) {
      if (target.attempt > 1) job.steps.unshift(...control)
      else job.steps.push(...control)
    }
    job.steps.push({ ...failed, at: Date.now() })
    await basis(state)
    const archive = structuredClone(state)
    finish(archive, job.id, 'failed', failed.error)
    const saved = archive.jobs.find((x) => x.id === job.id)
    assert.equal(saved.status, 'failed')
    assert.equal(saved.snapshot, undefined)
    assert.deepEqual(saved.steps, job.steps)
    await basis(archive)

    async function basis(snapshot) {
      await open('office', snapshot)
      await report.press('Enter')
      const status = snapshot === state ? 'running' : 'failed'
      await page.locator('.report-detail .status.' + status).waitFor()
      const rows = facts.locator('.facts-branches > div')
      const failure = await text(rows.filter({ hasText: failed.branch }).filter({ hasText: failed.error }))
      const key = [job.review, kind, mixed ? 'mixed' : 'single', status].join('/')
      checkStatus(key + '/failure', fields(failure)[1], failed.status)
      const evidence = await disclosure(facts, 1)
      const citation = evidence.getByRole('link', { name: 'https://example.org/format' })
      assert.equal(await citation.count(), kind === 'valid' ? 1 : 0)
      if (kind === 'valid') {
        assert.equal(await citation.getAttribute('href'), 'https://example.org/format')
        assert.match(await evidence.innerText(), /核对导出格式的版本差异/)
      }
      await verify(target, check, expected)
      if (mixed) await verify(control[1], control[2], 'valid')

      async function verify(delivery, review, expectation) {
        const label = key + '/' + delivery.branch
        const line = fields(await text(rows.filter({ hasText: delivery.branch })))
        const branch = evidence.locator(':scope > section').filter({ hasText: delivery.summary })
        const heading = fields(await text(branch.locator(':scope > b')))
        const summary = fields(await text(branch.locator(':scope > div').first()))
        const valid = expectation === 'valid'
        expectEqual(label + '/branch', heading[0].match(/[\d.]+/)?.[0], delivery.branch)
        // A completed work step may coexist with a pending review. The
        // review verdict and current evidence below remain mandatory.
        checkStatus(label + '/row', line[1], delivery.status, valid ? undefined : 'pending')
        checkStatus(label + '/stage', heading.at(-1), delivery.status, valid ? undefined : 'pending')
        expectEqual(label + '/attempt', Number(heading[1].match(/\d+/)?.[0]), delivery.attempt)
        const record = branch.locator(':scope > section:visible')
        const body = (await record.allInnerTexts()).join('\n')
        const required = [
          review.role,
          review.checks.verified,
          ...delivery.published.flatMap((f) => [f.path, f.digest]),
        ]
        if (valid)
          expectEqual(
            label + '/evidence',
            required.filter((value) => !body.includes(value)),
            [],
          )
        if (expectation === 'excluded') expectEqual(label + '/excluded', await record.count(), 0)
        for (const [source, verdict] of [
          ['row', line[5]],
          ['basis', summary[1]],
        ]) {
          results.add((source === 'row' ? line[1] : heading.at(-1)) + ' → ' + verdict)
          checkStatus(label + '/' + source + '/review', verdict, valid ? 'verified' : 'pending')
        }
      }
    }
  }
}

async function question(page, open, sample, expectEqual) {
  const { state, job, other } = sample
  job.steps = []
  const live = { ...other, threadId: 'thread', turnId: 'turn', instanceId: 'input' }
  job.live = [live]
  const broker = requestBroker({ read: () => state, update: () => state.seq++ })
  const controller = new AbortController()
  const answer = broker.request(
    job.id,
    other.actor,
    {
      method: 'item/tool/requestUserInput',
      params: { ...live, questions: [{ id: 'range', question: '导出范围？' }] },
    },
    controller.signal,
  )
  state.requests = broker.list()
  const [request] = state.requests
  const actions = []
  await page.route('**/api/action', async (route) => {
    const action = route.request().postDataJSON()
    actions.push(action)
    broker.answer(action)
    state.requests = broker.list()
    await route.fulfill({ json: { state, result: true } })
  })
  try {
    await open('chat')
    const dock = page.locator('.question-dock')
    const panel = dock.locator('.ask-panel')
    const field = panel.getByRole('textbox')
    const collapse = panel.locator('.ask-heading button')
    const reopen = dock.locator('.question-resume')
    const draft = '上月记录'
    await fits(panel)
    await field.fill(draft)
    await page.keyboard.press('Shift+Tab')
    assert.equal(await focusOn(collapse), true)
    await page.keyboard.press('Enter')
    await panel.waitFor({ state: 'hidden' })
    const collapsed = await focusOn(reopen)
    expectEqual('collapse', collapsed, true)
    // Recover only after recording a failure, to exercise both halves on a broken build.
    if (collapsed !== true) await reopen.focus()
    await page.keyboard.press('Space')
    await reopen.waitFor({ state: 'hidden' })
    const expanded = await focusOn(collapse)
    expectEqual('expand', expanded, true)
    if (expanded !== true) await collapse.focus()
    await page.keyboard.press('Tab')
    assert.ok(await field.evaluate((el) => el === document.activeElement))
    assert.equal(await field.inputValue(), draft)
    assert.equal(actions.length, 0)
    for (const button of await panel.locator('.actions button').all()) {
      await page.keyboard.press('Tab')
      assert.equal(await focusOn(button), true)
    }
    await page.keyboard.press('Enter')
    await panel.waitFor({ state: 'hidden' })
    assert.equal(actions.length, 1)
    for (const key of ['id', 'org', 'job', 'actor', 'instanceId', 'threadId', 'turnId'])
      assert.equal(actions[0][key], request[key], key)
    assert.equal(actions[0].type, 'respond')
    assert.equal(actions[0].allow, true)
    assert.deepEqual((await answer).answers.range.answers, [draft])
    assert.equal(broker.list().length, 0)
    console.log('Question focus and reply', { collapsed, expanded, replies: actions.length })
  } finally {
    controller.abort()
    await answer.catch(() => {})
  }
}

// Against the build under test, run CHROMIUM_PATH=... npm run test:ui -- --task-facts.
// Serve the real bundle. Replay isolated API snapshots and route replies through
// the request broker; no model, shared job or external service is involved.
export async function taskFactsUI(ctx, url, seed, directory) {
  const errors = []
  const assets = ['app.js', 'app.css']
  const digests = assets.map((name) =>
    hash('sha256', readFileSync(new URL('../plugins/codex-council/public/' + name, import.meta.url))),
  )
  for (const [width, zoom, fullReview, cases] of [
    [
      1280,
      1,
      'fixed',
      [
        [archives, 'parent'],
        [question, 'parent'],
      ],
    ],
    [390, 1, 'parent', [[question, 'parent']]],
    [
      390,
      1.25,
      'adaptive',
      [
        [archives, 'adaptive'],
        [question, 'parent'],
      ],
    ],
  ]) {
    // Collect independent failures so a lost summary cannot mask a second
    // entry point, an invalid sibling or the return focus.
    const expectEqual = (label, actual, expected) => {
      if (!isDeepStrictEqual(actual, expected))
        errors.push(width + '@' + zoom + ' ' + label + ' ' + JSON.stringify({ actual, expected }))
    }
    // Keep the full original matrix and run the transition controls at every size.
    const reviews = ['fixed', 'parent', 'adaptive'].map((review) => [waits, review, review !== fullReview])
    const progress = [
      [timelinePages, fullReview],
      [taskOriginal, fullReview],
      [liveProgress, fullReview],
      [instanceProgress, fullReview],
    ]
    for (const [test, review, transitionOnly] of [...progress, ...reviews, ...cases]) {
      const page = await ctx.newPage()
      try {
        page.on('pageerror', (error) => errors.push(error))
        page.setDefaultTimeout(4500)
        await page.setViewportSize({ width, height: 880 })
        const sample = fixture(seed, directory, review)
        let snapshot
        await page.route('**/api/state', (r) => r.fulfill({ json: snapshot }))
        await page.route('**/api/briefs', (r) =>
          r.fulfill({ json: { copies: r.request().postDataJSON().texts } }),
        )
        async function open(tab, state = sample.state, verifyBundle = false) {
          snapshot = state
          const checks = (verifyBundle ? assets : []).map(async (name, i) => {
            const response = await page.waitForResponse(url + '/' + name)
            const loaded = hash('sha256', await response.body())
            console.log('Review', name, width, zoom, review, tab, loaded)
            expectEqual(review + '/' + tab + '/' + name, loaded, digests[i])
          })
          await Promise.all([...checks, page.goto(url + '/?tab=' + tab)])
          if (zoom !== 1) await page.evaluate((z) => (document.documentElement.style.zoom = z), zoom)
        }
        await test(page, open, sample, expectEqual, transitionOnly)
      } catch (error) {
        errors.push(error)
      } finally {
        await page.close()
      }
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Task facts UI failed')
  console.log('Task facts UI passed')
}
