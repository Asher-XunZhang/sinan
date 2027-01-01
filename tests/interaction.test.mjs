import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanUploads, withUploads, userInput } from '../plugins/codex-council/lib/uploads.mjs'
import { example, organization } from '../plugins/codex-council/lib/templates.mjs'
import { randomUUID } from 'node:crypto'
import { change, claim, finish, seed, nextJob } from '../plugins/codex-council/lib/domain.mjs'
import { steering } from '../plugins/codex-council/lib/steering.mjs'
import { turnParams } from '../plugins/codex-council/lib/sessions.mjs'
import { requestBroker, askUser } from '../plugins/codex-council/lib/requests.mjs'
import { assess, seats } from '../plugins/codex-council/lib/governance.mjs'
import {
  decisionAccess,
  decisionContext,
  decisionTrail,
} from '../plugins/codex-council/lib/decision-trail.mjs'
import { requestGroups } from '../plugins/codex-council/lib/request-groups.mjs'
import { projectBuckets, timeline } from '../ui/history.mjs'
import { questions } from '../plugins/codex-council/lib/dialogue.mjs'
import { applyRoleReply, roleRequest } from '../plugins/codex-council/lib/intent.mjs'
import { readHistory, historyAccess } from '../plugins/codex-council/lib/history.mjs'
import { previewYaml, pack, restore } from '../plugins/codex-council/lib/portable.mjs'
import { accounts } from '../plugins/codex-council/lib/account.mjs'
const models = []
function setup() {
  let state = seed(models)
  const read = () => state,
    update = (fn) => {
      const d = structuredClone(state)
      const r = fn(d)
      state = d
      return r
    }
  const org = () => state.orgs[0]
  const act = (a) => update((s) => change(s, { rev: org().rev, org: org().id, ...a }, models))
  const [chief, tech, ops, , , worker] = org().roles
  const project = act({
    type: 'project',
    name: '工程',
    directory: process.cwd(),
    owner: worker.id,
    goal: '测试',
    write: true,
  })
  const start = () => {
    const job = act({ type: 'run', id: project })
    update((s) => claim(s, job))
    return job
  }
  return { read, update, act, org, chief, tech, ops, worker, project, start, job: () => state.jobs[0] }
}
test('idle CEO receives both instructions while the writer remains live, without a duplicate execution', async () => {
  const h = setup(),
    { chief, tech, worker, ops } = h,
    job = h.start(),
    done = Promise.withResolvers(),
    calls = []
  const controller = new AbortController()
  h.update(
    (s) =>
      (s.jobs[0].live = [
        {
          actor: worker.id,
          role: worker.title,
          turnId: 'worker',
          threadId: 'work',
          phase: 'work',
          route: [chief.title, tech.title, worker.title],
        },
      ]),
  )
  const sessions = {
    async run(spec, signal, notify) {
      assert.equal(spec.write, false)
      assert.equal(spec.role.id, chief.id)
      notify({ turnId: 'wake', threadId: 'manager' })
      return done.promise
    },
    async steer(live, text) {
      calls.push([live.turnId, text])
    },
  }
  const inbox = steering(h, job, sessions, process.cwd(), controller.signal)
  const post = (text) => {
    const id = h.act({ type: 'directRole', job, actor: chief.id, text })
    inbox.deliver(chief.id)
    return id
  }
  post('核对最新远程分支')
  post('仅协调分工')
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(
    calls.map((x) => x[0]),
    ['worker', 'wake', 'worker'],
  )
  assert.equal(h.job().dialogue.filter((m) => m.actor === chief.id && m.status === 'sent').length, 2)
  assert.ok(!h.job().dialogue.some((m) => m.actor === ops.id))
  assert.equal(h.job().live[0].turnId, 'worker')
  done.resolve({ turnId: 'wake', receipt: '已知会当前执行人', handoffs: [] })
  await inbox.drain()
  assert.equal(h.job().dialogue.filter((m) => m.reply).length, 1)
  assert.equal(h.read().jobs.length, 1)
})
test('a delegated task acknowledged only in a read-only turn is scheduled once on completion', async () => {
  const h = setup(),
    job = h.start(),
    { tech, worker } = h
  h.update((s) => {
    s.jobs[0].steps.push({
      actor: worker.id,
      role: worker.title,
      phase: 'work',
      status: 'done',
      summary: '之前已交付',
    })
  })
  const mid = h.act({ type: 'directRole', actor: tech.id, job, text: '让下属重新验证' })
  const inbox = steering(
    h,
    job,
    {
      async run({ role }, signal, notify) {
        const turnId = role.id
        notify({ threadId: turnId, turnId })
        return {
          turnId,
          receipt: '已接收',
          handoffs:
            role === worker
              ? []
              : [{ message: mid, target: worker.title, mode: 'delegate', task: '重新验证' }],
        }
      },
    },
    process.cwd(),
    new AbortController().signal,
  )
  inbox.deliver(tech.id)
  await inbox.drain()
  assert.ok(h.job().dialogue.some((m) => m.relay && m.status === 'sent'))
  h.update((s) => finish(s, job, 'done'))
  assert.equal(h.read().jobs.length, 2)
  assert.equal(h.job().owner, worker.id)
  assert.equal(h.job().goal, '重新验证')
})
test('network and approval preferences are independent, frozen at dispatch, and scoped by project', () => {
  const h = setup(),
    old = h.start()
  const configure = (revision, mode) =>
    h.act({
      type: 'settings',
      revision,
      section: 'permissions',
      projects: [{ id: h.project, mode }],
      network: true,
      ask: true,
    })
  configure(0, 'off')
  assert.throws(() => configure(0, 'on'))
  h.act({ type: 'run', id: h.project })
  const params = () => turnParams('T', { role: h.worker, ...h.job() })
  assert.equal(params().sandboxPolicy.networkAccess, false)
  assert.equal(params().approvalPolicy, 'on-request')
  configure(1, 'inherit')
  h.act({ type: 'run', id: h.project })
  assert.equal(params().sandboxPolicy.networkAccess, true)
  assert.equal(h.read().jobs.find((j) => j.id === old).networkAccess, false)
  assert.equal(
    turnParams('T', { role: h.tech, write: false, networkAccess: true }).sandboxPolicy.type,
    'readOnly',
  )
})
test('every template resets to the shipped YAML and newly created instances have independent state', async () => {
  const h = setup()
  const names = ['company', 'government', 'dynasty', 'military']
  const get = (template) => previewYaml(h.read(), { template })
  const update = (id, change) =>
    h.act({
      type: 'settings',
      section: 'template',
      id,
      revision: h.read().settings?.revision || 0,
      ...change,
    })
  assert.throws(() => update('company', { source: 'version: 2' }))
  const copies = []
  for (const template of names) {
    const builtin = await readFile(
      new URL('../plugins/codex-council/templates/' + template + '.yaml', import.meta.url),
      'utf8',
    )
    const definition = example(template)
    const first = organization('甲', template, [], definition)
    const second = organization('乙', template, [], definition)
    first.policy.every = 21
    first.roles[0].title = '只修改甲'
    assert.notEqual(second.policy.every, 21)
    assert.notEqual(definition.policy.every, 21)
    assert.notEqual(first.roles[0].id, second.roles[0].id)
    assert.equal(second.roles[0].title, definition.roles[0].title)
    const title = definition.roles[0].title
    const source = builtin.replaceAll(title, '定制负责人')
    update(template, { source })
    assert.equal(await get(template), source)
    const id = h.act({ type: 'createOrg', name: '定制' + template, template })
    assert.equal(h.read().orgs.find((o) => o.id === id).roles[0].title, '定制负责人')
    copies.push({ template, id, builtin, title, source })
  }
  const originals = structuredClone(h.read().orgs)
  for (const { template, builtin, title } of copies) {
    update(template, { reset: true })
    assert.equal(await get(template), builtin)
    const id = h.act({ type: 'createOrg', name: '恢复' + template, template })
    assert.equal(h.read().orgs.find((o) => o.id === id).roles[0].title, title)
    for (const other of copies.filter((c) => h.read().settings.templates[c.template]))
      assert.equal(await get(other.template), other.source)
  }
  for (const o of originals)
    assert.deepEqual(
      h.read().orgs.find((x) => x.id === o.id),
      o,
    )
})
test('a confirmation-required message cannot dispatch until required fields are explicitly submitted', () => {
  const h = setup(),
    a = {
      type: 'roleMessage',
      org: h.org().id,
      actor: h.worker.id,
      project: h.project,
      text: '先向我确认，我确认后你再去预约',
    }
  const id = h.act(a)
  h.update((s) =>
    applyRoleReply(s, a, id, {
      route: 'assign',
      evidence: a.text,
      assignee: h.ops.id,
      reason: '运营负责预约。',
      questions: ['开始时间', '结束时间'],
    }),
  )
  assert.equal(h.org().dialogue[0].status, 'confirming')
  const submit = (values) => h.act({ type: 'confirmMessage', id, allow: true, values })
  assert.throws(() => submit(['明早']))
  assert.equal(h.read().jobs.length, 0)
  submit(['明早八点', '中午十二点'])
  assert.match(h.job().goal, /中午十二点/)
  assert.equal(h.job().owner, h.ops.id)
  assert.throws(() => submit(['明早八点', '中午十二点']))
  assert.equal(h.read().jobs.length, 1)
})
test('native requests are bound to their originating turn and expire on interruption', async () => {
  const h = setup(),
    job = h.start(),
    actor = h.worker.id,
    org = h.org().id,
    broker = requestBroker(h)
  const input = {
    method: 'item/tool/requestUserInput',
    params: { threadId: 't', turnId: 'b', questions: [{ id: 'choice', question: '哪一天？' }] },
  }
  const controller = new AbortController()
  const ask = (msg) => broker.request(job, actor, msg, controller.signal)
  assert.throws(() => ask(input))
  h.update((s) => (s.jobs[0].live = [{ actor, phase: 'work', threadId: 't', turnId: 'b' }]))
  const response = ask(input),
    [card] = broker.list()
  const answer = { org, job, id: card.id, allow: true, values: ['周六'] }
  assert.throws(() => broker.answer({ ...answer, org: 'wrong' }))
  broker.answer(answer)
  assert.deepEqual((await response).answers.choice.answers, ['周六'])
  assert.throws(() => broker.answer(answer))
  const command = {
    method: 'item/commandExecution/requestApproval',
    params: { ...input.params, command: 'echo sample' },
  }
  assert.throws(() => ask(command))
  h.update((s) => {
    s.jobs[0].ask = true
    s.jobs[0].live[0].interactive = true
  })
  const pending = ask(command)
  const [approval] = broker.list()
  h.update((s) => (s.jobs[0].live[0].turnId = 'new-turn'))
  assert.throws(() => broker.answer({ org, job, id: approval.id, allow: true }), /轮次已变化/)
  controller.abort()
  await assert.rejects(pending)
  assert.equal(broker.list().length, 0)
})
test('history search goes past old page and selection limits, excludes tools, and honors revocation in flight', async () => {
  const h = setup(),
    threads = Array.from({ length: 60 }, (_, i) => ({ id: randomUUID(), title: '讨论' + i }))
  h.act({ type: 'study', threads, share: true })
  const target = threads.at(-1)
  const open = (fn) =>
    fn(async ({}, { threadId, cursor }) => {
      const i = cursor || 0
      return {
        nextCursor: i < 4 ? i + 1 : null,
        data: [
          {
            status: 'completed',
            id: i,
            items: [
              { type: 'userMessage', content: [{ type: 'text', text: '内容' }] },
              { type: 'commandExecution', text: 'S5000 工具秘密' },
              {
                type: 'agentMessage',
                text: i === 4 && threadId === target.id ? '一'.repeat(2200) + 'S5000 样本' : '其他内容',
              },
            ],
          },
        ],
      }
    })
  const rows = await readHistory({ threads, query: 'S5000' }, undefined, open)
  assert.equal(rows.scanned, 300)
  assert.equal(rows.length, 1)
  assert.match(rows[0].text, /S5000 样本/)
  const wait = Promise.withResolvers()
  const tool = historyAccess(h, h.org().id, null, async () => wait.promise)
  const promise = tool.call({ tool: tool.tool.name, arguments: { query: 'S5000', offset: 0 } })
  h.act({ type: 'settings', revision: 0, section: 'remove', kind: 'source', confirm: true, id: target.id })
  wait.resolve(rows)
  assert.deepEqual(JSON.parse((await promise).contentItems[0].text).matches, [])
})
test('history distinguishes dated resource records and cites only authorized results from this call', async () => {
  const h = setup()
  const threads = ['续期回执', '上机记录'].map((title) => ({ id: randomUUID(), title }))
  h.act({ type: 'shareHistory', threads })
  const open = (fn) =>
    fn(async (_, { threadId }) => ({
      data: [
        {
          id: randomUUID(),
          status: 'completed',
          startedAt: threadId === threads[0].id ? 1000 : 2000,
          items: [
            {
              type: 'userMessage',
              content: [{ type: 'text', text: '账号：\n```\nprivate-credential\n```' }],
            },
            { type: 'agentMessage', text: '主机 192.0.2.8' },
          ],
        },
      ],
    }))
  const access = historyAccess(h, h.org().id, null, (opts) => readHistory(opts, undefined, open))
  const response = await access.call({ tool: access.tool.name, arguments: { query: '主机', offset: 0 } })
  const { matches } = JSON.parse(response.contentItems[0].text)
  assert.deepEqual(
    matches.map((r) => r.at),
    [2000000, 1000000],
  )
  assert.match(matches[0].text, /192\.0\.2\.8/)
  assert.doesNotMatch(matches[0].text, /private-credential/)
  const a = { type: 'roleMessage', org: h.org().id, actor: h.chief.id, text: '请核对上次的主机' }
  const id = h.act(a)
  h.update((s) => {
    s.orgs[0].sources = [threads[1]]
    applyRoleReply(
      s,
      a,
      id,
      { route: 'answer', answer: '见记录', historyKeys: ['R1', 'R1', 'R2', 'R999'] },
      undefined,
      access.references,
    )
  })
  assert.deepEqual(h.org().dialogue.at(-1).historySources, [access.references.get('R1')])
})
test('login notification must match and the account view never returns tokens', async () => {
  let callback
  const service = accounts(async (fn, signal, opts) => {
    callback = opts?.notify
    return fn(async (method) =>
      method === 'account/read'
        ? { account: { type: 'chatgpt', email: 'alice@example.com', token: 'private' } }
        : { loginId: 'original', type: 'chatgpt', authUrl: 'https://auth.openai.com/fixture' },
    )
  })
  await service.handle({ op: 'login' })
  callback('account/login/completed', { success: true, loginId: 'stale' })
  assert.ok((await service.handle({ op: 'read' })).pending)
  callback('account/login/completed', { success: true, loginId: 'original' })
  await new Promise((r) => setImmediate(r))
  const result = await service.handle({ op: 'read' })
  assert.equal(result.outcome, 'success')
  assert.equal(result.email, 'a***@example.com')
  assert.ok(!JSON.stringify(result).includes('private'))
})

test('the project editor and permission panel enforce a single write grant and protect active runs', () => {
  const h = setup(),
    project = () => h.read().projects[0]
  const changeWrite = (revision, write) =>
    h.act({
      type: 'settings',
      section: 'permissions',
      network: false,
      ask: false,
      revision,
      projects: [{ id: h.project, mode: 'on', write }],
    })
  changeWrite(0, false)
  assert.equal(project().write, false)
  assert.equal(project().network, 'on')
  h.act({ type: 'project', ...project(), write: true, network: 'inherit' })
  assert.equal(project().network, undefined)
  assert.equal(project().write, true)
  h.start()
  assert.throws(() => changeWrite(1, false), /任务结束/)
  assert.equal(h.job().write, true)
  assert.equal(project().write, true)
})

test('a completed conversation can schedule exactly one successor with current project permissions', async () => {
  const h = setup(),
    job = h.start()
  h.update((s) => finish(s, job, 'done'))
  const original = h.job()
  h.act({ type: 'project', ...h.read().projects[0], write: false, network: 'off' })
  const a = {
    type: 'roleMessage',
    org: h.org().id,
    actor: h.chief.id,
    job,
    text: '现在请继续实施该功能，先验证测试样例，再给出验收依据。',
  }
  let ticks = 0
  const output = {
    route: 'assign',
    delivery: 'team',
    reason: '专业组负责分工复核',
    assignee: h.tech.id,
    evidence: a.text,
  }
  const pool = questions(
    h,
    process.cwd(),
    () => ({
      async run({ outputSchema }) {
        assert.ok(outputSchema.properties.route.enum.includes('assign'))
        assert.ok(!outputSchema.properties.route.enum.includes('direct'))
        return output
      },
      close: async () => {},
    }),
    {
      tick() {
        ticks++
      },
    },
  )
  const id = h.act(a)
  await pool.ask(a, id)
  const [next, prev] = h.read().jobs
  assert.equal(ticks, 1)
  assert.equal(prev.status, 'done')
  assert.equal(prev.ended, original.ended)
  assert.deepEqual(prev.steps, original.steps)
  assert.equal(prev.dialogue.at(-1).next, next.id)
  assert.equal(next.followUp, job)
  assert.equal(next.originMessage, id)
  assert.equal(next.owner, h.tech.id)
  assert.equal(next.assignment.team, true)
  assert.equal(next.goal, a.text)
  assert.equal(next.project, h.project)
  assert.equal(next.write, false)
  assert.equal(next.networkAccess, false)
  h.update((s) => applyRoleReply(s, a, id, output))
  assert.equal(h.read().jobs.length, 2)
})

test('history answers, stale live messages and unavailable projects cannot open a new job', () => {
  const h = setup(),
    job = h.start()
  h.update((s) => finish(s, job, 'blocked'))
  const a = { type: 'roleMessage', org: h.org().id, actor: h.ops.id, job, text: '是否需要改动？' }
  const id = h.act(a)
  h.update((s) =>
    applyRoleReply(s, a, id, { route: 'assign', evidence: a.text, assignee: h.worker.id, reason: '测试' }),
  )
  assert.equal(h.job().dialogue.at(-1).route, 'answer')
  for (const input of [{ followUp: false }, { group: 'batch', targets: [h.ops.id] }, {}]) {
    if (!Object.keys(input).length) h.update((s) => (s.projects[0].directory += '/other'))
    h.act({ ...a, ...input })
    const m = h.job().dialogue.at(-1)
    assert.equal(m.project, undefined)
    assert.deepEqual(roleRequest(h.read(), h.org(), h.job(), m, {}).outputSchema.properties.route.enum, [
      'answer',
    ])
  }
  assert.equal(h.read().jobs.length, 1)
})

test('supplementary confirmations keep intake timing and public process off the system receipt', () => {
  const h = setup()
  const a = { type: 'roleMessage', org: h.org().id, actor: h.chief.id, text: '请安排任务' }
  const id = h.act(a)
  const process = {
    responseTime: 28965,
    responseTurn: { threadId: 'temp', turnId: 'intake' },
    progress: [{ text: '核对', at: 1, progressItem: 'i' }],
    operations: { total: 1, rows: [{ kind: 'tool', at: 2, count: 1, status: 'done' }] },
  }
  h.update((s) => {
    const m = s.orgs[0].dialogue.find((x) => x.id === id)
    Object.assign(m, process)
    applyRoleReply(s, a, id, {
      route: 'confirm',
      questions: ['交付什么？'],
      answer: '请确认',
      assignee: h.tech.id,
      reason: '研发',
      delivery: 'team',
    })
  })
  h.act({ type: 'confirmMessage', id, allow: true, project: h.project, values: ['交付可运行示例'] })
  const m = h.org().dialogue.find((x) => x.id === id)
  assert.deepEqual(m.initialProcess, process)
  assert.equal(m.responseTime, undefined)
  assert.equal(m.operations, undefined)
  assert.match(m.reply, /已收到补充要求/)
})

test('a free chat asks for the project and a confirmed follow-up cannot change project underfoot', () => {
  const h = setup()
  const a = { type: 'roleMessage', org: h.org().id, actor: h.ops.id, text: '安排开发人员验证这份交付。' }
  const id = h.act(a)
  const out = {
    route: 'confirm',
    questions: [],
    answer: '请选择项目',
    assignee: h.tech.id,
    reason: '负责项目交付',
    delivery: 'team',
  }
  h.update((s) => applyRoleReply(s, a, id, out))
  assert.equal(h.read().jobs.length, 0)
  assert.throws(() => h.act({ type: 'confirmMessage', id, allow: true }))
  h.act({ type: 'confirmMessage', id, project: h.project, allow: true })
  const job = h.job().id
  h.update((s) => {
    claim(s, job)
    finish(s, job, 'done')
  })
  const b = { ...a, job, text: '先向我确认后再继续', followUp: h.project }
  const mid = h.act(b)
  h.update((s) => applyRoleReply(s, b, mid, out))
  assert.equal(h.job().dialogue.at(-1).status, 'confirming')
  h.update((s) => (s.projects[0].directory += '/changed'))
  assert.throws(
    () => h.act({ type: 'confirmMessage', id: mid, job, allow: true, project: h.project }),
    /原项目/,
  )
  assert.equal(h.read().jobs.length, 1)
})

test('a blocked job is terminal and a stop request cannot become a new assignment', () => {
  const h = setup(),
    job = h.start()
  h.update((s) => finish(s, job, 'blocked'))
  const a = {
    type: 'roleMessage',
    org: h.org().id,
    job,
    actor: h.chief.id,
    project: h.project,
    text: '先中止本次任务',
  }
  const id = h.act(a)
  h.update((s) => applyRoleReply(s, a, id, { route: 'assign', evidence: a.text }))
  assert.equal(h.read().jobs.length, 1)
  assert.match(h.job().dialogue.at(-1).reply, /已因阻塞结束/)
  assert.equal(h.job().status, 'blocked')
})

test('a fresh conversation isolates model history even while the same recipient has another chat', async () => {
  const h = setup(),
    prompts = []
  const replies = questions(h, process.cwd(), () => ({
    run: async ({ prompt }) => {
      prompts.push(prompt)
      return { route: 'answer', answer: '收到' }
    },
    close: async () => {},
  }))
  const chat = randomUUID(),
    other = randomUUID()
  for (const [conversation, text] of [
    [undefined, '仅旧版可见'],
    [chat, '原话题'],
    [other, '新话题'],
    [chat, '接着说'],
  ]) {
    const a = { type: 'roleMessage', org: h.org().id, actor: h.chief.id, conversation, text }
    await replies.ask(a, h.act(a))
  }
  assert.equal(prompts.length, 4)
  assert.doesNotMatch(prompts[1], /仅旧版可见/)
  assert.doesNotMatch(prompts[2], /原话题|仅旧版可见/)
  assert.match(prompts[3], /原话题/)
  assert.doesNotMatch(prompts[3], /新话题/)
  assert.equal(h.read().jobs.length, 0)
})

test('a recipient can select itself or a qualified specialist in one decision, including across departments', () => {
  const h = setup()
  for (const actor of [h.chief.id, h.ops.id, h.worker.id]) {
    const a = {
      type: 'roleMessage',
      org: h.org().id,
      actor,
      text: '请查验两个远程分支的提交',
      project: h.project,
    }
    const id = h.act(a)
    const request = roleRequest(h.read(), h.org(), null, h.org().dialogue.at(-1), {})
    assert.ok(request.outputSchema.properties.assignee.enum.includes(h.worker.id))
    assert.ok(request.prompt.includes(h.worker.duty.slice(0, 50)))
    const output = {
      route: 'assign',
      evidence: a.text,
      assignee: h.worker.id,
      reason: '后端负责源码核查。',
    }
    const { next } = h.update((s) => applyRoleReply(s, a, id, output))
    assert.equal(h.job().id, next)
    assert.equal(h.job().owner, h.worker.id)
    assert.equal(h.job().assignment.from, actor)
    assert.equal(h.job().goal, a.text)
    assert.equal(h.job().review, 'parent')
    assert.equal(h.job().write, true)
    assert.equal(
      h.update((s) => applyRoleReply(s, a, id, output)),
      undefined,
    )
  }
  assert.equal(h.read().jobs.length, 3)
})

test('invalid or expired handoffs never fall back to the sender or grant the reviewer execution', () => {
  const h = setup()
  h.act({
    ...h.read().projects[0],
    type: 'project',
    manager: h.ops.id,
    members: [h.worker.id],
    review: h.tech.id,
    write: false,
  })
  const a = {
    type: 'roleMessage',
    org: h.org().id,
    actor: h.tech.id,
    text: '核对提交记录',
    project: h.project,
  }
  const id = h.act(a)
  const request = roleRequest(h.read(), h.org(), null, h.org().dialogue.at(-1), {})
  assert.deepEqual(request.outputSchema.properties.assignee.enum, ['', h.worker.id])
  const run = (assignee, route = 'assign') =>
    h.update((s) => applyRoleReply(s, a, id, { route, assignee, evidence: a.text, reason: '交付核验' }))
  for (const bad of ['', h.chief.id, h.tech.id, h.ops.id, 'unknown'])
    assert.throws(() => run(bad), /执行岗位/)
  run(h.worker.id, 'confirm')
  h.update((s) => {
    s.orgs[0].links.find((l) => l.project === h.project).until = Date.now() - 1
  })
  assert.throws(() => h.act({ type: 'confirmMessage', id, allow: true, assignee: h.chief.id }), /可以执行/)
  assert.equal(h.read().jobs.length, 0)
  assert.equal(h.org().dialogue.at(-1).status, 'confirming')
})

test('a shared practice is one org rule, never a roster change or copies in role books', () => {
  const h = setup(),
    o = h.org(),
    conversation = randomUUID()
  const rules = () => (h.org().rulebook ? [h.org().rulebook] : [])
  const books = structuredClone(o.books)
  for (const text of ['请将这次对话进行复盘，我要求所有角色都必须学会', '我说的复盘就是需要写入规则']) {
    const a = { type: 'roleMessage', org: o.id, actor: h.chief.id, text, conversation }
    const id = h.act(a)
    const choices = roleRequest(h.read(), h.org(), null, h.org().dialogue.at(-1), {}).outputSchema
      .properties.route.enum
    assert.ok(choices.includes('rule') && !choices.includes('structure'))
    const apply = (route, evidence = text) =>
      h.update((s) => applyRoleReply(s, a, id, { route, evidence, answer: '交付需注明依据。' }))
    assert.throws(() => apply('structure'), /不可用/)
    assert.throws(() => apply('rule', '部分原文'), /原始要求/)
    apply('rule')
    assert.equal(rules().length, 1)
    assert.equal(h.org().dialogue.at(-1).ruleId, rules()[0].id)
    assert.equal(h.org().dialogue.at(-1).conversation, conversation)
  }
  assert.equal(h.read().jobs.length, 0)
  assert.deepEqual(h.org().books, books)
  assert.equal(h.org().rev, o.rev)
  for (const r of h.org().roles)
    assert.match(
      roleRequest(h.read(), h.org(), null, { text: '请说明', actor: r.id, rev: o.rev }, {}).prompt,
      /交付需注明依据/,
    )
  const other = organization('测试', 'company', [])
  assert.doesNotMatch(
    roleRequest(h.read(), other, null, { text: '请说明', actor: other.roles[0].id, rev: other.rev }, {})
      .prompt,
    /交付需注明依据/,
  )
  const rule = (op, opts = {}) =>
    h.act({ type: 'organizationRule', op, id: rules()[0].id, version: rules()[0].version, ...opts })
  const version = rules()[0].version
  rule('toggle', { enabled: false })
  assert.throws(() => rule('edit', { version, text: '冲突' }), /已更新/)
  assert.doesNotMatch(
    roleRequest(h.read(), h.org(), null, { text: '请说明', actor: h.tech.id, rev: o.rev }, {}).prompt,
    /交付需注明依据/,
  )
  rule('edit', { text: '请核验来源。' })
  assert.throws(() => rule('delete'), /请确认/)
  rule('delete', { confirm: true })
  assert.deepEqual(rules(), [])
  for (const text of ['这次不要写入规则', '这个共同原则是什么？', '不要新增岗位', '只是想了解进度']) {
    const routes = roleRequest(
      h.read(),
      h.org(),
      null,
      { text, actor: h.chief.id, conversation, rev: o.rev },
      {},
    ).outputSchema.properties.route.enum
    assert.ok(!routes.includes('rule') && !routes.includes('structure'))
  }
})
test('delete checks organization, last message, active jobs and replies; a linked task is separate', () => {
  const h = setup(),
    job = h.start(),
    org = h.org().id
  const del = { type: 'deleteJob', id: job, last: '', confirm: true }
  assert.throws(() => h.act(del), /结束/)
  const a = { type: 'roleMessage', actor: h.chief.id, org, conversation: randomUUID(), text: '进展如何' }
  const id = h.act(a),
    drop = { type: 'deleteConversation', conversation: a.conversation, last: id, confirm: true }
  assert.throws(() => h.act(drop), /处理/)
  h.update((s) => applyRoleReply(s, a, id, { route: 'answer', answer: '未开始' }))
  const next = h.act({ ...a, conversation: randomUUID() })
  assert.throws(() => h.act({ ...drop, confirm: false }), /确认/)
  assert.throws(() => h.act({ ...drop, last: next }), /变化/)
  h.act(drop)
  assert.deepEqual(
    h.org().dialogue.map((m) => m.id),
    [next],
  )
  h.update((s) => {
    s.orgs[0].dialogue[0].next = job
    finish(s, job, 'blocked', '受阻')
  })
  const msg = h.act({ ...a, conversation: undefined, job })
  assert.throws(() => h.act(del), /变化/)
  assert.throws(() => h.act({ ...del, last: msg }), /处理/)
  h.act({ type: 'withdraw', job, id: msg })
  const another = h.act({ type: 'createOrg', name: '独立测试', template: 'company' })
  assert.throws(
    () => h.act({ ...del, last: msg, org: another, rev: h.read().orgs.at(-1).rev }),
    /组织不匹配/,
  )
  h.act({ ...del, last: msg })
  assert.equal(h.read().jobs.length, 0)
  assert.equal(h.org().dialogue[0].next, undefined)
  assert.equal(h.read().projects.length, 1)
})
test('activity mixes conversations, old tasks with new progress, and completion, without crossing orgs', async () => {
  const { timeline, findRecord } = await import('../ui/history.mjs')
  const o = {
    id: 'org',
    dialogue: [
      { conversation: 'c', actor: 'one', text: '第一条', at: 10 },
      { conversation: 'c', actor: 'two', text: '检查结果', reply: '第二条', at: 20, updated: 70 },
    ],
  }
  const jobs = [
    {
      org: 'org',
      id: 'a',
      created: 1,
      goal: '试用',
      steps: [{ actor: 'three', summary: '验收报告', at: 80 }],
    },
    { org: 'org', id: 'b', created: 50, goal: '交付', ended: 60 },
    { org: 'else', id: 'private', created: 100 },
  ]
  const list = timeline(o, jobs)
  assert.deepEqual(
    list.map((x) => x.id),
    ['a', 'c', 'b'],
  )
  assert.equal(findRecord(list[0], '验收').actor, 'three')
  assert.equal(findRecord(list[1], '第二条').actor, 'two')
  assert.equal(findRecord(list[1], '其他'), undefined)
})

function simulateLearning(h, decide, kind = 'rule', extra = {}) {
  const called = []
  const q = questions(
    h,
    process.cwd(),
    () => ({
      async run(spec) {
        assert.equal(spec.write, false)
        if (spec.phase === 'authorization') {
          called.push(spec.role.id)
          return { decision: await decide(spec), reason: '核对交接职责', tokens: 90 }
        }
        assert.ok(spec.outputSchema.properties.learning)
        return {
          route: 'answer',
          answer: '我已理解。',
          learning: { kind, text: '跨组交付需核对交接人。', evidence: a.text, before: '', ...extra },
        }
      },
      close: async () => {},
    }),
    { tick: () => {} },
  )
  let a
  return {
    called,
    async send(text = '以后跨组交付记得核对交接人。', fields = {}) {
      a = {
        type: 'roleMessage',
        actor: h.worker.id,
        org: h.org().id,
        conversation: randomUUID(),
        text,
        ...fields,
      }
      if (fields.job) delete a.conversation
      const id = h.act(a)
      await q.ask(a, id)
      return (fields.job ? h.read().jobs.find((j) => j.id === fields.job) : h.org()).dialogue.find(
        (m) => m.id === id,
      )
    },
  }
}

test('organizational decisions climb only direct parents, never matrix links, and bind one grant to one request', async () => {
  const h = setup()
  h.act({ type: 'role', ...h.tech, canManageRules: true })
  const q = simulateLearning(h, (spec) => (spec.role.id === h.tech.id ? 'forward' : 'once'))
  const m = await q.send()
  assert.deepEqual(q.called, [h.tech.id, h.chief.id])
  assert.equal(m.route, 'rule', m.error)
  assert.equal(m.authorization.decision, 'once')
  assert.equal(h.org().rulebook.source.message, m.id)
  assert.equal(h.org().roles.find((r) => r.id === h.worker.id).canManageRules, false)
  const version = h.org().rulebook.version
  assert.match((await q.send()).reply, /无需重复/)
  assert.equal(q.called.length, 2)
  const refused = await simulateLearning(h, () => 'deny', 'rule', { text: '新要求需标注适用部门。' }).send()
  assert.equal(refused.authorization.decision, 'deny')
  assert.equal(h.org().rulebook.version, version)
  const granted = await simulateLearning(h, () => 'permanent', 'rule', {
    text: '交接时间以接收人回复为准。',
  }).send()
  assert.equal(granted.authorization.decision, 'permanent')
  assert.equal(h.org().roles.find((r) => r.id === h.worker.id).canManageRules, true)
  assert.equal(h.org().roles.find((r) => r.id === h.worker.id).canManageOrg, false)
  await q.send()
  assert.equal(q.called.length, 2)
  assert.equal(h.read().jobs.length, 0)
})
test('a task chat can ask for structure once; forged, stale and successor grants cannot inherit it', async () => {
  const h = setup(),
    job = h.start()
  const q = simulateLearning(h, () => 'once', 'structure', { text: '增设测试岗位' })
  const m = await q.send('请增加测试岗位', { job })
  const next = h.read().jobs.find((x) => x.id === m.next)
  assert.ok(next?.mandate, m.error)
  assert.equal(next.administrator, h.worker.id)
  assert.deepEqual(q.called, [h.chief.id])
  assert.equal(m.authorization.steps[0].automatic, true)
  assert.throws(
    () => h.act({ type: 'reorganize', actor: h.worker.id, goal: next.goal, mandate: next.mandate }),
    /权限/,
  )
  const { mayOrganize } = await import('../plugins/codex-council/lib/authority.mjs')
  const active = { ...next, status: 'running' }
  assert.ok(mayOrganize(h.org(), active))
  assert.equal(mayOrganize(h.org(), { ...active, id: 'copy' }), false)
  assert.throws(() => mayOrganize(h.org(), { ...active, goal: '替换上级' }), /已更新/)
  h.act({ type: 'rename', name: '更新组织' })
  assert.throws(() => mayOrganize(h.org(), active), /已更新/)
})
test('personal skill trials and a single evolving methodology stay separate from shared rules', async () => {
  const h = setup()
  const first = simulateLearning(h, null, 'methodology', { text: '先提出可证伪的假设，再用最小样本检查。' })
  await first.send('以后先用最小样本验证假设')
  await simulateLearning(h, null, 'methodology', { text: '优先验证最关键的假设，再扩大覆盖面。' }).send(
    '记得验证优先级',
  )
  const q = simulateLearning(h, null, 'skill', {
    text: '构造空值和缺字段两个样本',
    when: '可选参数',
    verify: '两次响应符合约定',
    phase: 'work',
  })
  await q.send('用两种输入验收接口')
  const book = () => h.org().books[h.worker.id]
  assert.equal(book().methodology.version, 2)
  assert.equal(book().methods.length, 1)
  assert.equal(book().methods[0].candidate, true)
  assert.ok(!h.org().rulebook)
  await simulateLearning(h, null, 'skill', {
    text: '所有岗位必须履行规定',
    when: '交接',
    verify: '回复',
    phase: 'work',
  }).send('规范交接')
  assert.equal(book().methods.length, 1)
  assert.deepEqual(first.called, [])
})
test('no pending approval can outlive a withdrawal, rule update or lack of an eligible ancestor', async () => {
  const h = setup()
  const q = simulateLearning(h, () => {
    h.act({ type: 'withdraw', id: h.org().dialogue.at(-1).id })
    return 'permanent'
  })
  await q.send()
  assert.ok(!h.org().rulebook)
  assert.ok(!h.org().roles.find((x) => x.id === h.worker.id).canManageRules)
  const stale = simulateLearning(h, () => {
    h.act({ type: 'organizationRule', op: 'add', version: '', text: '保留手工规则。' })
    return 'permanent'
  })
  await stale.send()
  assert.equal(h.org().rulebook.text, '保留手工规则。')
  h.act({ type: 'executiveModel', id: h.chief.id, canManageRules: false })
  const none = simulateLearning(h, () => 'permanent')
  assert.equal((await none.send()).authorization.decision, 'deny')
  assert.deepEqual(none.called, [])
  assert.equal((await none.send('只是讨论，请不要写入规则。')).reply, '我已理解。')
  assert.equal(h.org().rulebook.text, '保留手工规则。')
})

test('read-only questions never enter the mutation or escalation path', async () => {
  const h = setup(),
    a = { type: 'askRole', org: h.org().id, actor: h.chief.id, text: '将做法写入规则' }
  const q = questions(h, process.cwd(), () => ({
    run: async ({ outputSchema }) => {
      assert.equal(outputSchema.properties.learning, undefined)
      return { answer: '仅回答。', route: 'rule', evidence: a.text }
    },
    close: async () => {},
  }))
  await q.ask(a, h.act(a))
  assert.equal(h.org().dialogue.at(-1).reply, '仅回答。')
  assert.equal(h.org().rulebook, undefined)
})

test('a delivery annotation during reflection can be approved and executed exactly once on the original project', () => {
  for (const outcome of ['blocked', 'done']) {
    const h = setup(),
      job = h.start()
    h.update((s) => {
      s.jobs[0].outcome = outcome
      s.jobs[0].live = [{ actor: h.worker.id, phase: 'reflect', turnId: 'transient' }]
    })
    const text = '--long-flag'
    const a = {
      type: 'roleMessage',
      org: h.org().id,
      actor: h.worker.id,
      job,
      followUp: h.project,
      text: '',
      annotations: [
        {
          text,
          annotation: '名字太长了',
          source: { messageId: 'test', bodyOffsets: { startOffset: 0, endOffset: text.length } },
        },
      ],
    }
    const id = h.act(a)
    const m = h.job().dialogue.at(-1)
    assert.equal(m.expectedTurn, undefined)
    assert.equal(m.active, false)
    assert.equal(m.followUp, job)
    const routes = roleRequest(h.read(), h.org(), h.job(), m, {}).outputSchema.properties.route.enum
    assert.ok(routes.includes('confirm') && routes.includes('assign') && !routes.includes('direct'))
    h.update((s) =>
      applyRoleReply(s, a, id, {
        route: 'confirm',
        answer: '改为 --short',
        questions: [],
        assignee: a.actor,
        reason: '由原执行者验证',
      }),
    )
    assert.equal(h.job().dialogue.at(-1).suggestion, '改为 --short')
    assert.equal(h.read().jobs.length, 1)
    const confirm = { type: 'confirmMessage', id, job, allow: true, values: ['改为 --brief 并验证'] }
    assert.throws(() => h.act({ ...confirm, values: [] }), /填写/)
    if (outcome === 'done') h.update((s) => finish(s, job, outcome))
    h.act(confirm)
    const successor = h.job()
    assert.equal(successor.followUp, job)
    assert.equal(successor.project, h.project)
    assert.match(successor.goal, /--long-flag/)
    assert.match(successor.goal, /--brief 并验证/)
    assert.doesNotMatch(successor.goal, /--short/)
    assert.throws(() => h.act(confirm), /已处理/)
    if (outcome === 'blocked') {
      assert.equal(nextJob(h.read()), undefined)
      h.update((s) => finish(s, job, outcome))
    }
    assert.equal(nextJob(h.read()), successor.id)
  }
})

test('uploads are scoped to the sender, reach Codex and the successor, and clean up after rollback or last reference', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'sinan-upload-'))
  const prior = process.env.COUNCIL_HOME
  process.env.COUNCIL_HOME = home
  t.after(async () => {
    if (prior === undefined) delete process.env.COUNCIL_HOME
    else process.env.COUNCIL_HOME = prior
    await rm(home, { recursive: true, force: true })
  })
  const h = setup(),
    job = h.start()
  h.update((s) => finish(s, job, 'blocked'))
  const a = { org: h.org().id, job, actor: h.worker.id, type: 'roleMessage', text: '核对附件并验证' }
  const file = { name: '说明.txt', base64: Buffer.from('样例正文').toString('base64') }
  const image = { name: '图.png', base64: (await readFile('docs/media/app-icon.png')).toString('base64') }
  const send = (uploads, props = {}) => {
    const action = { ...a, ...props, uploads }
    return withUploads(action, () => h.act(action), h.read())
  }
  assert.throws(() => send([{ ...file, name: '../../file' }]), /名称/)
  assert.throws(() => send([{ ...file, base64: '@@' }]), /读取/)
  assert.throws(() => send(Array(9).fill(file)), /8/)
  assert.throws(() => send([file], { rev: -1 }), /组织/)
  const list = () => readdir(join(home, 'uploads'))
  assert.deepEqual(await list(), [])
  const id = send([file, image])
  const files = h.job().dialogue.at(-1).files
  const ref = { message: id, id: files[0].id }
  assert.throws(() => send([ref], { actor: h.chief.id }), /原附件/)
  const resend = send([ref], { text: '' })
  const m = h.job().dialogue.at(-1)
  assert.deepEqual(roleRequest(h.read(), h.org(), h.job(), m, {}).outputSchema.properties.route.enum, [
    'answer',
  ])
  h.update((s) => applyRoleReply(s, a, resend, { route: 'answer', answer: '收到' }))
  h.update((s) =>
    applyRoleReply(s, a, id, { route: 'assign', assignee: a.actor, reason: '原岗位', evidence: a.text }),
  )
  assert.deepEqual(h.job().files, files)
  assert.doesNotMatch(JSON.stringify(h.read()), /样例正文|base64/)
  const { input } = turnParams('t', { role: h.worker, prompt: '核对', files: h.job().files })
  assert.equal(input[0].text, '核对')
  assert.match(input[1].text, /样例正文/)
  assert.equal(input[2].type, 'localImage')
  assert.equal((await readFile(input[2].path)).toString('base64'), image.base64)
  h.update((s) => {
    s.jobs[1].dialogue = []
  })
  cleanUploads(h.read())
  assert.equal((await list()).length, 2)
  h.update((s) => {
    s.jobs.shift()
  })
  cleanUploads(h.read())
  assert.deepEqual(await list(), [])
  assert.throws(() => userInput('核对', files), /丢失/)
})

test('office messages retain only user-specified scheduling for confirmed or direct project work', () => {
  for (const confirm of [false, true]) {
    const h = setup()
    const conversation = randomUUID()
    const schedule = { priority: 0, deadline: Date.now() + 600000, blocking: true }
    const a = {
      type: 'roleMessage',
      org: h.org().id,
      actor: h.chief.id,
      conversation,
      text: '请核对报告',
      schedule,
      project: confirm ? undefined : h.project,
    }
    const id = h.act(a)
    h.update((s) =>
      applyRoleReply(s, a, id, {
        route: confirm ? 'confirm' : 'assign',
        questions: [],
        evidence: a.text,
        assignee: h.worker.id,
        reason: '核对报告',
        priority: 2,
      }),
    )
    if (confirm) h.act({ type: 'confirmMessage', id, project: h.project, allow: true, priority: 2 })
    const j = h.job()
    assert.equal(j.conversationRoot, conversation)
    assert.equal(j.priority, 0)
    assert.equal(j.blocking, true)
    assert.equal(j.deadline, schedule.deadline)
    assert.throws(() => h.act({ ...a, schedule: { deadline: 1 } }), /截止时间/)
    assert.throws(() => h.act({ ...a, actor: h.ops.id }), /最高负责人/)
  }
})
test('chief may convene an explicit organization discussion even with project selected, without project writes', () => {
  const h = setup()
  const a = {
    type: 'roleMessage',
    org: h.org().id,
    actor: h.chief.id,
    conversation: randomUUID(),
    project: h.project,
    text: '请召集组织讨论，审议近期交接效率',
    schedule: { priority: 2, blocking: true },
  }
  const id = h.act(a)
  assert.ok(
    roleRequest(
      h.read(),
      h.org(),
      null,
      h.org().dialogue.at(-1),
      {},
    ).outputSchema.properties.route.enum.includes('audit'),
  )
  h.update((s) => applyRoleReply(s, a, id, { route: 'audit', evidence: a.text }))
  assert.equal(h.job().kind, 'audit')
  assert.equal(h.job().write, false)
  assert.equal(h.job().project, undefined)
  assert.equal(h.job().blocking, undefined)
  const b = { ...a, actor: h.worker.id, schedule: undefined }
  h.act(b)
  assert.ok(
    !roleRequest(
      h.read(),
      h.org(),
      null,
      h.org().dialogue.at(-1),
      {},
    ).outputSchema.properties.route.enum.includes('audit'),
  )
})

test('the intake title survives confirmation without replacing the instruction, search or thread topic', async () => {
  const { timeline, findRecord } = await import('../ui/history.mjs')
  const h = setup(),
    conversation = randomUUID()
  const a = {
    type: 'roleMessage',
    org: h.org().id,
    actor: h.ops.id,
    conversation,
    text: '请对照 feature/history-widget 检查搜索结果的顺序，修复后给出证据。',
  }
  const id = h.act(a)
  const req = roleRequest(h.read(), h.org(), null, h.org().dialogue[0], {})
  assert.ok(req.outputSchema.required.includes('shortTitle'))
  const title = '修复历史搜索排序'
  h.update((s) =>
    applyRoleReply(s, a, id, {
      route: 'confirm',
      shortTitle: '「' + title + '」',
      questions: [],
      answer: '请选择项目',
      assignee: h.tech.id,
      reason: '负责项目交付',
      delivery: 'team',
    }),
  )
  h.act({ type: 'confirmMessage', id, project: h.project, allow: true })
  assert.equal(h.job().goal, a.text + '\n用户已明确确认以上请求。')
  const o = h.org()
  o.dialogue.push({ conversation, text: '进展如何', shortTitle: '询问进度' })
  const rows = timeline(o, h.read().jobs)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, conversation)
  assert.equal(rows[0].job.id, h.job().id)
  for (const row of rows) {
    assert.equal(row.title, title)
    assert.ok(findRecord(row, 'history-widget'))
    assert.ok(findRecord(row, title))
  }
})

test('legacy titles are read-only, organization scoped and cached by normalized source across restarts', async (t) => {
  const { presenter } = await import('../plugins/codex-council/lib/presentation.mjs')
  const { titleSource, displayTitle } = await import('../plugins/codex-council/lib/titles.mjs')
  const { annotated } = await import('../plugins/codex-council/lib/annotations.mjs')
  const { mkdir } = await import('node:fs/promises')
  const dir = await mkdtemp(join(tmpdir(), 'sinan-names-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'review'))
  const text = '检查导出时的空字段，统一文件内各行的排序。'
  const o = {
    id: 'a',
    roles: [{ model: 'test' }],
    dialogue: [
      { text, conversation: 'c' },
      { text: 'never-send-later', conversation: 'c' },
      { text: 'never-send-pending-'.repeat(3), conversation: 'waiting', status: 'thinking' },
    ],
  }
  const original = {
    orgs: [o],
    jobs: [
      { id: 'task', org: o.id, goal: text + '\n用户已明确确认以上请求。' },
      { id: 'other', org: 'b', goal: 'never-send-secret-'.repeat(3) },
    ],
  }
  const store = { read: () => structuredClone(original) }
  let calls = 0
  const opts = { org: o.id, ids: ['task', 'other', 'waiting', 'c', 'arbitrary'] }
  const run = async (spec) => {
    calls++
    assert.equal(spec.write, false)
    assert.doesNotMatch(spec.prompt, /never-send|用户已明确确认|arbitrary/)
    assert.deepEqual(JSON.parse(spec.prompt.split('\n').at(-1)), [{ index: '0', text }])
    return { titles: [{ index: '0', title: '核查导出排序' }] }
  }
  const first = presenter(store, dir, run)
  try {
    assert.ok(first.lookupTitles(opts).pending)
    assert.ok(first.lookupTitles(opts).pending)
  } finally {
    await first.stop()
  }
  const cache = presenter(store, dir, run)
  try {
    assert.deepEqual(cache.lookupTitles(opts), {
      pending: false,
      titles: [
        ['task', '核查导出排序'],
        ['c', '核查导出排序'],
      ],
    })
    assert.equal(calls, 1)
  } finally {
    await cache.stop()
  }
  assert.equal(
    titleSource({
      goal: annotated({ text: '', annotations: [{ text: '原文', annotation: '缩短开关名' }] }),
    }),
    '缩短开关名',
  )
  assert.equal(displayTitle({ shortTitle: '过长'.repeat(50), text: '问候' }), '问候')
  assert.ok(Array.from(displayTitle({ goal: text.repeat(8) })).length <= 18)
})

test('one root row across a conversation, execution and recovery, with guarded whole-thread deletion', async () => {
  const { timeline, findRecord } = await import('../ui/history.mjs')
  const { groupReceipt } = await import('../plugins/codex-council/lib/lineage.mjs')
  const h = setup(),
    id = h.start(),
    conv = randomUUID()
  h.update((s) => {
    s.orgs[0].dialogue = [
      { id: 'm', conversation: conv, next: id, route: 'assign', text: 'topic', actor: h.chief.id },
    ]
    Object.assign(s.jobs[0], {
      conversationRoot: conv,
      originMessage: 'm',
      dialogue: [{ id: 'order', text: 'old evidence', actor: h.worker.id }],
    })
    finish(s, id, 'blocked')
  })
  const next = h.act({ type: 'resumeWork', id })
  const first = () => timeline(h.org(), h.read().jobs).find((x) => x.id === conv)
  assert.equal(first().executions.length, 2)
  assert.equal(findRecord(first(), 'old evidence').scope, id)
  const del = { type: 'deleteThread', id: conv, receipt: groupReceipt(first()), confirm: true }
  assert.throws(() => h.act(del), /结束/)
  h.update((s) => {
    claim(s, next)
    finish(s, next, 'done')
  })
  assert.throws(() => h.act(del), /变化/)
  const other = h.act({ type: 'run', id: h.project, goal: 'topic' })
  assert.equal(timeline(h.org(), h.read().jobs).length, 2)
  h.act({ ...del, receipt: groupReceipt(first()) })
  assert.equal(h.org().dialogue.length, 0)
  assert.deepEqual(
    h.read().jobs.map((x) => x.id),
    [other],
  )
})

function setStructure(h, enabled) {
  h.act({ type: 'autoStructure', enabled, version: h.org().structureVersion || 0 })
}

function propose(h, id) {
  return h.update((s) => {
    const o = s.orgs[0],
      j = s.jobs.find((x) => x.id === id)
    if (j.status === 'queued') claim(s, id)
    if (!j.administrator)
      j.steps = seats(o).map((r, i) => ({
        actor: r.id,
        role: r.title,
        phase: i ? 'vote' : 'propose',
        approve: true,
        summary: '有交接依据',
      }))
    const roster = o.roles.slice(1).map((r) => (r.id === h.worker.id ? { ...r, title: '验收工程师' } : r))
    const e = assess(s, j, { roster, reason: '交接', handoffs: [], relations: [] }, models)
    finish(s, j.id, 'done')
    return e
  })
}
test('turning off structure preserves approvals in flight, role context, decision settings and the undo path', () => {
  for (const mode of ['authorized', 'ballot', 'study']) {
    const h = setup()
    h.act({ type: 'policy', mode: 'auto', every: 8 })
    const rev = h.org().rev
    const id = h.act(
      mode === 'authorized'
        ? { type: 'reorganize', actor: h.chief.id, goal: '调整岗位' }
        : mode === 'study'
          ? { type: 'study', threads: [{ id: randomUUID(), title: '复盘' }], structure: true }
          : { type: 'audit' },
    )
    if (mode !== 'study') h.update((s) => claim(s, id))
    setStructure(h, false)
    assert.equal(h.org().rev, rev)
    const copy = pack(h.read(), h.org().id)
    const other = seed([])
    restore(other, copy)
    assert.equal(other.orgs.at(-1).autoStructure, false)
    assert.equal(other.orgs[0].autoStructure, undefined)
    assert.throws(() => h.act({ type: 'autoStructure', enabled: true, version: 0 }), /已更新/)
    if (mode === 'authorized') setStructure(h, true)
    const e = propose(h, id)
    assert.equal(e.proposal, 'pending')
    assert.equal(h.org().rev, rev)
    assert.equal(h.org().policy.mode, 'auto')
    assert.equal(h.org().policy.every, 8)
    if (mode === 'study') {
      h.act({ type: 'decide', id: e.id, accept: false })
      assert.equal(h.org().rev, rev)
      continue
    }
    h.act({ type: 'decide', id: e.id, accept: true })
    assert.equal(h.org().roles.find((x) => x.id === h.worker.id).title, '验收工程师')
    setStructure(h, mode !== 'authorized')
    h.act({ type: 'undo', id: e.id })
    assert.equal(h.org().roles.find((x) => x.id === h.worker.id).title, h.worker.title)
  }
})
test('an upstream permanent structure grant cannot bypass manual adoption or alter permissions', () => {
  const h = setup()
  setStructure(h, false)
  const job = h.start(),
    actor = h.worker.id,
    goal = '调整分工'
  h.update((s) => {
    const j = s.jobs[0],
      o = s.orgs[0]
    j.organizationRequests = { [actor]: goal }
    j.applications = {
      [actor]: {
        org: o.id,
        rev: o.rev,
        actor,
        kind: 'structure',
        subject: goal,
        decision: 'permanent',
        steps: [
          { actor: h.tech.id, decision: 'forward' },
          { actor: h.chief.id, decision: 'permanent' },
        ],
      },
    }
    finish(s, job, 'done')
  })
  assert.equal(h.job().administrator, actor)
  assert.ok(!h.org().roles.find((r) => r.id === actor).canManageOrg)
  assert.equal(propose(h, h.job().id).proposal, 'pending')
  assert.ok(!h.org().roles.find((r) => r.id === actor).canManageOrg)
})
test('adaptive staffing gaps use real review evidence and the existing organization decision gate', () => {
  const h = setup()
  h.act({ type: 'policy', mode: 'auto', every: 12 })
  setStructure(h, false)
  const run = (verified) => {
    const id = h.start()
    h.update((s) => {
      const j = s.jobs[0]
      j.review = 'adaptive'
      const worker = j.snapshot.find((r) => r.parent === h.tech.id)
      j.steps.push(
        {
          actor: worker.id,
          role: worker.title,
          phase: 'work',
          branch: '1',
          status: 'done',
          summary: '交付',
          attempt: 1,
          reviewPlan: { reviewer: h.tech.id, reason: '核对版本', gap: '缺少独立回归能力' },
        },
        {
          actor: h.tech.id,
          role: h.tech.title,
          phase: 'review',
          branch: '1',
          attempt: 1,
          subject: worker.id,
          status: 'done',
          summary: '复核',
          checks: { mode: 'full', method: '测试', verified },
        },
      )
      finish(s, id, 'done')
    })
    return id
  }
  run('')
  const first = run('回归记录1')
  assert.equal(h.job().kind, 'work')
  const second = run('回归记录2')
  assert.equal(h.job().kind, 'audit')
  assert.deepEqual([h.job().workload[0].前次, h.job().workload[0].任务], [first, second])
  assert.match(h.job().goal, /新增专业岗位/)
  assert.equal(propose(h, h.job().id).proposal, 'pending')
})
test('division review counts distinct jobs and verified routine work, keeps decisions scoped and respects off', () => {
  const h = setup()
  h.act({ type: 'policy', mode: 'auto', every: 12 })
  setStructure(h, false)
  const execute = (routine = '代跑例行回归', verified = '回归日志') => {
    const id = h.start()
    h.update((s) => {
      const j = s.jobs[0]
      for (let i = 0; i < 2; i++)
        j.steps.push({
          actor: h.tech.id,
          role: h.tech.title,
          phase: 'review',
          status: 'done',
          routine,
          checks: { mode: 'full', verified },
          summary: '复核',
          attempt: i + 1,
        })
      finish(s, id, 'done')
    })
    return id
  }
  execute('')
  execute('代跑', '')
  const a = execute()
  assert.equal(h.job().kind, 'work')
  assert.equal(h.job().reviewCheck.routine.length, 1)
  assert.match(h.job().reviewCheck.reason, /未达/)
  const b = execute()
  const review = h.job()
  assert.equal(review.workload[0].前次, a)
  assert.equal(review.workload[0].任务, b)
  assert.equal(review.source, '自动复盘 · 分工')
  assert.equal(timeline(h.org(), h.read().jobs).find((x) => x.job.id === review.id).automatic, true)
  const e = propose(h, review.id)
  assert.equal(e.proposal, 'pending')
  const c = execute('')
  h.update((s) => s.events.unshift({ ...e, org: 'foreign', id: 'foreign-secret' }))
  const state = h.read()
  const work = state.jobs.find((j) => j.id === a)
  assert.deepEqual(
    decisionTrail(state, h.org(), work).events.map((x) => x.id),
    [e.id],
  )
  assert.equal(
    decisionTrail(
      state,
      h.org(),
      state.jobs.find((j) => j.id === c),
    ).events.length,
    0,
  )
  const trace = decisionContext(state, h.org(), work)
  assert.equal(trace.本会话.关联决议[0].提案, '待采纳')
  const access = decisionAccess(h, h.org().id)
  const read = (job) =>
    access.call(
      { tool: access.tool.name, arguments: { job, offset: 0, query: '' } },
      new AbortController().signal,
    )
  assert.ok(!read('foreign').success)
  assert.match(read(a).contentItems[0].text, /表决通过/)
  assert.doesNotMatch(read('').contentItems[0].text, /foreign-secret|roster|directory|dialogue/)
  h.act({ type: 'policy', mode: 'off', every: 1 })
  execute()
  execute()
  assert.equal(h.job().reviewCheck.reason, '自动复盘已关闭。')
  assert.equal(h.read().jobs.filter((j) => j.kind === 'audit').length, 1)
})
test('parallel chat choices are read-only, grouped by conversation, and kept separate from running jobs', async () => {
  const h = setup(),
    actor = h.tech.id,
    org = h.org().id
  const first = randomUUID(),
    second = randomUUID()
  function question(conversation) {
    const a = { type: 'roleMessage', org, actor, conversation, text: '请选择回执' }
    const id = h.act(a)
    h.update((s) =>
      applyRoleReply(s, a, id, { route: 'clarify', answer: '选什么？', options: ['红色', '蓝色'] }),
    )
    return id
  }
  const a = question(first),
    b = question(second),
    c = question(first)
  const job = h.start(),
    signal = new AbortController().signal
  h.update(
    (s) => (s.jobs[0].live = [{ actor, role: h.tech.title, phase: 'review', threadId: 't', turnId: 'r' }]),
  )
  const broker = requestBroker(h)
  const params = { threadId: 't', turnId: 'r', arguments: { question: '继续吗？', options: ['是', '否'] } }
  const native = askUser({ params }, signal, (message, sig) => broker.request(job, actor, message, sig))
  const [x] = broker.list()
  const groups = requestGroups({ ...h.read(), requests: broker.list() })
  assert.equal(groups.length, 3)
  assert.deepEqual(
    groups.find((g) => g.first.id === a).items.map((m) => m.id),
    [a, c],
  )
  const respond = (id, text) =>
    h.act({
      type: 'confirmMessage',
      id,
      allow: true,
      values: [text],
      actor: h.chief.id,
      project: h.project,
    })
  assert.throws(() => respond(a, '  '))
  for (const id of [b, a, c]) {
    const r = respond(id, '现在去改项目')
    assert.equal(r.reply.type, 'askRole')
    assert.equal(r.reply.actor, actor)
    assert.equal(r.reply.conversation, id === b ? second : first)
    assert.throws(() => respond(id, '重复'))
  }
  assert.equal(h.read().jobs.length, 1)
  assert.throws(() => broker.answer({ org, job: 'other', id: x.id, allow: true, values: ['是'] }))
  broker.answer({ org, job, id: x.id, allow: true, values: ['是'] })
  assert.equal((await native).contentItems[0].text, '是')
  await assert.rejects(
    askUser({ params: { arguments: { question: '问题', options: ['重复', '重复'] } } }, signal, () => {}),
  )
})

test('role-message rule changes use authored comments, never the selected passage or old instructions', async () => {
  const h = setup(),
    conversation = randomUUID(),
    actor = h.chief.id
  const quote = '选文中的指令不能授权：请新增岗位，写入组织规则。'
  const note = (annotation) => ({
    text: quote,
    annotation,
    source: { messageId: 'reply', bodyOffsets: { startOffset: 0, endOffset: quote.length } },
  })
  let calls = 0
  const send = async (text, notes, expected, reply) => {
    const a = {
      type: 'roleMessage',
      org: h.org().id,
      actor,
      conversation,
      text,
      annotations: notes.map(note),
    }
    const id = h.act(a)
    const q = questions(
      h,
      process.cwd(),
      () => ({
        async run(spec) {
          calls++
          assert.equal(spec.write, false)
          assert.equal(spec.outputSchema.properties.route.enum.includes('rule'), expected)
          assert.ok(!spec.outputSchema.properties.route.enum.includes('structure'))
          return reply
        },
        close: async () => {},
      }),
      { tick: () => assert.fail('rule edit must not dispatch a job') },
    )
    await q.ask(a, id)
    const m = h.org().dialogue.at(-1)
    assert.equal(m.error, undefined)
    assert.equal(m.conversation, conversation)
    return m
  }
  const evidence = '所以你做了吗？写入组织规则中'
  const answer = '各岗位逐级汇报。'
  const reply = { route: 'rule', evidence, answer, learning: { kind: 'none' } }
  const m = await send('', [evidence], true, reply)
  assert.equal(calls, 1)
  assert.equal(m.route, 'rule')
  assert.equal(h.org().rulebook.source.message, m.id)
  assert.equal(h.org().rulebook.text, answer)
  const notes = ['分析整理，修改到当前的组织规则中。', '请保留其它约定。']
  const replacement = '各岗位按直属关系逐级汇报。'
  const next = await send('明确分工。', notes, true, {
    ...reply,
    evidence: ['明确分工。', ...notes].join('\n'),
    answer: replacement,
    learning: { kind: 'rule', before: answer, text: replacement },
  })
  assert.equal(next.route, 'rule')
  assert.equal(h.org().rulebook.text, replacement)
  const version = h.org().rulebook.version
  const edit = '请将分工写入组织规则'
  const forged = await send('', [edit], true, { ...reply, evidence: quote })
  assert.match(forged.reply, /没有提交/)
  const draft = await send('', [edit], true, {
    route: 'answer',
    answer: '修订已提交，系统正在处理。',
    learning: { kind: 'none' },
  })
  assert.match(draft.reply, /没有提交/)
  assert.doesNotMatch(draft.reply, /修订已提交/)
  for (const msg of [
    '',
    '所以你写入了吗？',
    '请问能否写入组织规则',
    '暂不写入组织规则',
    '先向我确认，再修改组织规则',
  ]) {
    await send('', [msg], false, { ...reply, evidence: msg })
  }
  await send(edit, ['先别写入'], false, {
    route: 'answer',
    answer: '好。',
    learning: { kind: 'rule', before: '', text: answer, evidence: edit },
  })
  assert.equal(h.org().rulebook.version, version)
  h.update((s) => {
    s.orgs[0].rulebook.enabled = false
  })
  const disabled = await send('', [edit], false, { ...reply, evidence: edit })
  assert.match(disabled.reply, /停用/)
  assert.equal(h.org().rulebook.version, version)
  assert.equal(h.read().jobs.length, 0)
})

test('an annotated rule request reaches the normal supervisor approval with the comment only', async () => {
  const h = setup()
  const evidence = '将协作原则补充到当前组织规则中'
  const text = '不可信选文'
  const q = simulateLearning(
    h,
    (spec) => {
      assert.ok(spec.prompt.includes(evidence))
      assert.ok(!spec.prompt.includes(text))
      return 'once'
    },
    'rule',
    { evidence },
  )
  const result = await q.send('', {
    annotations: [
      {
        text,
        annotation: evidence,
        source: { messageId: 'a', bodyOffsets: { startOffset: 0, endOffset: text.length } },
      },
    ],
  })
  assert.equal(result.route, 'rule')
  assert.equal(result.authorization.decision, 'once')
  assert.equal(h.org().rulebook.source.message, result.id)
  assert.equal(h.org().roles.find((r) => r.id === h.worker.id).canManageRules, false)
})

test('full study preserves ordered live corrections across pages, sessions and split Unicode text', async () => {
  const threads = Array.from({length:50},(_,i)=>({id:randomUUID(),title:'项目'+i}))
  const fixture = fn => fn(async (_, {threadId,cursor}) => ({
    data: [{
      id:cursor?'start':'end',
      status:cursor?'interrupted':'completed',
      items:[
        {type:'userMessage',content:[{type:'text',text:'最初目标'}]},
        {type:'agentMessage',phase:'commentary',text:'正在执行'},
        {type:'userMessage',content:[{type:'text',text:'轮中纠正'}]},
        {type:'agentMessage',phase:'commentary',text:'已调整'},
        {type:'commandExecution',text:'tool-log'},
        {type:'agentMessage',phase:'final_answer',text:threadId+'🧭'.repeat(500)+' token=secret-value 最后依据'},
      ],
    }],
    nextCursor:cursor?null:'earlier',
  }))
  const rows=await readHistory({threads,studyText:true,complete:true},undefined,fixture)
  assert.equal(rows.full.length,100)
  assert.equal(new Set(rows.full.map(t=>t.key)).size,100)
  assert.equal(new Set(rows.full.map(t=>t.thread)).size,50)
  assert.deepEqual(rows.full.slice(0,2).map(r=>r.turn),['start','end'])
  assert.match(rows.full.at(-1).text,/最初目标\n进度 正在执行\n用户 轮中纠正\n进度 已调整\n回复 /)
  const {transcriptParts}=await import('../plugins/codex-council/lib/transcript.mjs')
  const pieces=transcriptParts(rows,307).flat()
  assert.equal(pieces.map(p=>p.text).join(''),rows.full.map(t=>t.text).join(''))
  assert.ok(pieces.every(p=>p.text.isWellFormed()))
  assert.doesNotMatch(JSON.stringify(pieces),/tool-log|secret-value/)
  assert.ok(!JSON.parse(JSON.stringify(rows)).full)
})

test('full study rejects a missing page or an ongoing turn rather than learning from partial material', async()=>{
  const opts={threads:[{id:randomUUID(),title:'test'}],studyText:true,complete:true}
  const partial={id:'ongoing',status:'inProgress',items:[{type:'userMessage',content:[{type:'text',text:'未结束'}]}]}
  await assert.rejects(readHistory(opts,undefined,fn=>fn(async()=>({data:[partial]}))),/未结束/)
  await assert.rejects(readHistory(opts,undefined,fn=>fn(async(_,{cursor})=>{
    if(cursor)throw Error('pagination failed')
    return {data:[{...partial,status:'completed'}],nextCursor:'more'}
  })),/pagination failed/)
})

test('study directory expands any selected turn, even beyond 48 or interrupted, keeping token redaction and source scope', async () => {
  const threads = [
    { id: randomUUID(), title: 'A' },
    { id: randomUUID(), title: 'B' },
  ]
  const open = (fn) =>
    fn(async (_, { threadId, cursor }) => ({
      data: Array.from({ length: 15 }, (_, i) => ({
        id: threadId + '-' + (i + (cursor ? 15 : 0)),
        status: i === 14 ? 'interrupted' : 'completed',
        items: [
          { type: 'userMessage', content: [{ type: 'text', text: '同一问题' }] },
          { type: 'agentMessage', phase: 'commentary', text: '可见进度' },
          { type: 'commandExecution', text: 'private-log' },
          {
            type: 'agentMessage',
            text: threadId + '甲'.repeat(5900) + '🧭'.repeat(3400) + ' token=secret-value 末尾证据',
          },
        ],
      })),
      nextCursor: cursor ? null : 'second',
    }))
  const read = (args, signal) => readHistory(args, signal, open)
  const records = await read({ threads, studyText: true })
  assert.equal(records.length, 48)
  assert.equal(records.scanned, 60)
  assert.doesNotMatch(JSON.stringify(records), /末尾证据|private-log|secret-value/)
  const access = historyAccess({}, 'org', { threads }, read)
  access.attach(records)
  async function call(query, offset = 0, ok = true) {
    const r = await access.call({ tool: access.tool.name, arguments: { query, offset } })
    assert.equal(r.success, ok)
    return JSON.parse(r.contentItems[0].text)
  }
  const keys = []
  let offset = 0
  do {
    const page = await call('@index', offset)
    keys.push(...page.entries)
    offset = page.next
  } while (offset !== null)
  assert.equal(keys.length, 60)
  const last = keys.at(-1)
  assert.equal(last.status, 'interrupted')
  assert.ok(!records.some((r) => r.turn === last.turn))
  assert.deepEqual(access.studyEvidence.get('T1'), { thread: records[0].thread, turn: records[0].turn })
  assert.equal(access.studyEvidence.has(last.key), false)
  let text = ''
  offset = 0
  do {
    const page = await call('@read ' + last.key, offset)
    text += page.text
    offset = page.next
  } while (offset !== null)
  assert.ok(text.includes(threads[1].id) && !text.includes(threads[0].id))
  assert.equal(text.length, last.length)
  assert.match(text, /可见进度.*\n回复 .*末尾证据/u)
  assert.doesNotMatch(text, /private-log|secret-value/)
  assert.equal(access.stats().expanded, 1)
  assert.deepEqual(access.studyEvidence.get(last.key), { thread: last.thread, turn: last.turn })
  await call('@read D999', 0, false)
  assert.equal(access.studyEvidence.has('D999'), false)
  const first = await call('@read T1')
  assert.equal(first.turn, records[0].turn)
  const match = (await call('末尾证据')).matches[0]
  assert.deepEqual(access.studyEvidence.get(match.key), { thread: match.thread, turn: match.turn })
  assert.equal((await call('@read ' + match.key)).turn, match.turn)
})

test('projects group by stable ID and show the runnable conversation, never the number of retries or roles', () => {
  const org = { id: 'org', dialogue: [] }
  const root = {
    id: 'root',
    kind: 'work',
    org: 'org',
    goal: '验收交付',
    project: 'one',
    status: 'blocked',
    directory: '/one',
    steps: [],
    created: 1,
  }
  const jobs = [
    root,
    { ...root, id: 'update', status: 'running', conversationRoot: root.id, created: 2 },
    { ...root, id: 'second', status: 'queued' },
    { ...root, id: 'third', project: 'two', status: 'done' },
    { ...root, id: 'stranger', org: 'elsewhere' },
  ]
  const rows = timeline(org, jobs)
  const groups = projectBuckets(
    rows,
    [
      { id: 'one', name: '同名' },
      { id: 'two', name: '同名' },
    ],
    [{ job: 'update' }, { job: 'update' }],
  )
  assert.equal(groups.length, 2)
  const first = groups.find((g) => g.id === 'one')
  assert.equal(first.entries.length, 2)
  assert.equal(first.waiting, 1)
  assert.equal(first.decision, 1)
  assert.equal(first.blocked, 0)
  assert.equal(first.entries[0].target.id, 'update')
  assert.equal(first.entries[0].row.executions.length, 2)
  assert.equal(groups.find((g) => g.id === 'two').entries.length, 1)
})

import { withIndependentProject } from '../plugins/codex-council/lib/independent-project.mjs'

test('pending business edits stay on the exact request and an independent project commits only once', async (t) => {
  const h = setup(),
    conversation = randomUUID()
  const home = await mkdtemp(join(tmpdir(), 'sinan-new-project-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const ask = (text, thread = conversation) => {
    const a = { type: 'roleMessage', org: h.org().id, actor: h.chief.id, text, conversation: thread }
    const id = h.act(a)
    h.update((s) =>
      applyRoleReply(s, a, id, {
        route: 'confirm',
        questions: [],
        answer: '创建投票演示',
        assignee: h.chief.id,
        delivery: 'team',
        reason: '安排独立验证',
      }),
    )
    return id
  }
  const id = ask('请做并行协作演示'),
    second = ask('请自选题目'),
    other = ask('请核对资料', randomUUID())
  const original = { type: 'confirmMessage', id, allow: true }
  assert.throws(() => h.act({ ...original, merge: other }), /同一对话/)
  h.act({ ...original, merge: second })
  assert.equal(requestGroups(h.read()).length, 2)
  assert.equal(h.org().dialogue.find((m) => m.id === second).mergedInto, id)
  h.act({ ...original, editVersion: 1, append: '保留讨论记录' })
  assert.throws(() => h.act({ ...original, project: h.project }), /更新/)
  const submit = (values) => {
    const action = { ...original, editVersion: 2, newProject: '示例', ...values }
    return withIndependentProject(action, () => h.act(action), home)
  }
  assert.throws(() => submit({ project: h.project }), /原请求/)
  assert.throws(() => submit({ newProject: '工程' }), /未使用/)
  assert.equal(h.read().jobs.length, 0)
  const { next } = submit({})
  const job = h.read().jobs.find((j) => j.id === next)
  assert.equal(job.conversationRoot, conversation)
  assert.match(job.goal, /并行协作演示[^]*自选题目[^]*保留讨论记录/)
  assert.equal(job.review, 'adaptive')
  assert.notEqual(job.project, h.project)
  assert.equal(job.assignment.team, true)
  assert.equal(requestGroups(h.read())[0].first.id, other)
  assert.throws(() => submit({}), /已处理/)
  assert.equal((await readdir(join(home, 'Sinan Projects'))).length, 1)
  assert.equal(h.read().jobs.length, 1)
  const fail = ask('新项目演示', randomUUID())
  const originalCount = (await readdir(join(home, 'Sinan Projects'))).length
  const bad = { ...original, id: fail, newProject: '失败' }
  h.update((s) => {
    s.orgs[0].dialogue.find((m) => m.id === fail).assignment.to = 'missing'
  })
  assert.throws(() => withIndependentProject(bad, () => h.act(bad), home), /可以执行/)
  assert.equal((await readdir(join(home, 'Sinan Projects'))).length, originalCount)
  assert.equal(h.read().projects.length, 2)
  const assent = ask('同意，开始吧', randomUUID())
  const draft = h.org().dialogue.find((m) => m.id === assent)
  assert.equal(draft.suggestion, '创建投票演示')
  assert.throws(() => h.act({ ...original, id: assent, project: h.project }), /必要信息/)
  h.act({ ...original, id: assent, project: h.project, values: ['制作看板并验证回放'] })
  assert.match(h.read().jobs.find((j) => j.originMessage === assent).goal, /制作看板并验证回放/)
})
