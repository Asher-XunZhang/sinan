import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { change, claim, finish, seed } from '../plugins/codex-council/lib/domain.mjs'
import { steering } from '../plugins/codex-council/lib/steering.mjs'
import { turnParams } from '../plugins/codex-council/lib/sessions.mjs'
import { requestBroker } from '../plugins/codex-council/lib/requests.mjs'
import { applyRoleReply } from '../plugins/codex-council/lib/intent.mjs'
import { readHistory, historyAccess } from '../plugins/codex-council/lib/history.mjs'
import { previewYaml } from '../plugins/codex-council/lib/portable.mjs'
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
test('saved templates are validated and reset without changing existing organizations', async () => {
  const h = setup(),
    get = () => previewYaml(h.read(), { template: 'company' }),
    builtin = await get()
  const update = (revision, source, reset) =>
    h.act({ type: 'settings', section: 'template', id: 'company', revision, source, reset })
  assert.throws(() => update(0, 'version: 2'))
  const custom = builtin.replaceAll('研发总监', '架构总监')
  update(0, custom)
  assert.equal(await get(), custom)
  h.act({ type: 'createOrg', name: '第二家公司', template: 'company' })
  assert.equal(h.read().orgs[1].roles[1].title, '架构总监')
  assert.equal(h.org().roles[1].title, '研发总监')
  update(1, null, true)
  assert.equal(await get(), builtin)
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
    applyRoleReply(s, a, id, { route: 'assign', evidence: a.text, questions: ['开始时间', '结束时间'] }),
  )
  assert.equal(h.org().dialogue[0].status, 'confirming')
  const submit = (values) => h.act({ type: 'confirmMessage', id, allow: true, values })
  assert.throws(() => submit(['明早']))
  assert.equal(h.read().jobs.length, 0)
  submit(['明早八点', '中午十二点'])
  assert.match(h.job().goal, /中午十二点/)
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
