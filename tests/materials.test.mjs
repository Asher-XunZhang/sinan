import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../plugins/codex-council/lib/store.mjs'
import { change } from '../plugins/codex-council/lib/domain.mjs'
import { savePackage } from '../plugins/codex-council/lib/portable.mjs'
import {
  materials,
  materialBundle,
  materialData,
  importCounts,
  previewMaterials,
} from '../plugins/codex-council/lib/materials.mjs'

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'sinan-material-test-'))
  const models = [{ name: 'local', levels: ['high'] }]
  let db = openStore(home, models)
  t.after(() => {
    db.close()
    rmSync(home, { recursive: true, force: true })
  })
  const state = () => db.read(),
    org = () => state().orgs[0],
    rows = () => materials(org(), state().projects, state().jobs)
  db.update((s) => {
    const o = s.orgs[0],
      r = o.roles[0]
    o.dialogue = [
      {
        id: 'message',
        at: 123,
        text: '原始提问',
        reply: '原始答复',
        status: 'answered',
        role: r.title,
        threadId: 'secret',
        conversation: 'chat',
      },
    ]
    o.books = {
      [r.id]: {
        duty: r.duty,
        methodology: { text: '岗位方法', version: 5, updated: 20 },
        projects: { p: { methodology: { text: '项目限定', version: 2, updated: 21, requires: ['db'] } } },
        methods: [
          {
            id: 'id',
            phase: 'review',
            when: '变更',
            how: '回放',
            verify: '核对',
            project: 'p',
            version: 4,
            good: 8,
            verified: 8,
            crossProject: true,
            proof: 'secret',
          },
        ],
        history: [
          { at: 1, lesson: '验收心得', job: 'old', phase: 'work', outcome: 'done' },
          { at: 2, job: 'other', phase: 'work', outcome: 'blocked' },
        ],
      },
    }
  })
  function act(a) {
    const o = org()
    return db.update((s) =>
      change(
        s,
        {
          type: 'settings',
          section: 'materials',
          org: o.id,
          rev: o.rev,
          revision: s.settings?.revision || 0,
          ...a,
        },
        models,
      ),
    )
  }
  const edit = (row, patch) =>
    act({
      op: patch ? 'edit' : 'delete',
      key: row.key,
      before: materialData(row),
      version: row.version,
      confirm: true,
      data: { ...row.data, ...patch },
    })
  return {
    home,
    rows,
    org,
    state,
    act,
    edit,
    reopen() {
      db.close()
      db = openStore(home, models)
    },
  }
}
test('资料只导出选中的正文，导入原子校验、隔离权限、保留冲突并可重启', async (t) => {
  const { home, org, state, rows, act, reopen, edit } = setup(t)
  const list = rows()
  const args = { directory: home, org: org().id, output: 'materials', keys: list.map((r) => r.key) }
  await assert.rejects(savePackage(state(), { ...args, keys: ['unknown'] }), /范围/)
  const file = await savePackage(state(), args)
  const raw = readFileSync(file, 'utf8'),
    bundle = JSON.parse(raw)
  assert(!raw.includes('secret'))
  assert.equal(bundle.items.length, 6)
  const preview = () => importCounts(previewMaterials(bundle, rows()))
  assert.deepEqual(preview(), { new: 0, conflict: 0, duplicate: 6 })
  bundle.items[0].data.text = '另一种方案'
  bundle.items.push({ ...bundle.items[1], title: '新项目', enabled: true, authority: true, job: 'fake' })
  assert.deepEqual(preview(), { new: 1, conflict: 1, duplicate: 5 })
  const counts = preview()
  assert.throws(
    () =>
      act({
        op: 'import',
        bundle: { ...bundle, items: [...bundle.items, { kind: 'constructor' }] },
        counts,
      }),
    /无效/,
  )
  assert.equal(rows().length, 6)
  act({ op: 'import', bundle, counts, keep: true })
  reopen()
  assert.equal(rows().length, 8)
  assert.equal(preview().duplicate, 7)
  assert(!JSON.stringify(org().savedMaterials).includes('authority'))
  assert.equal(org().books[org().roles[0].id].methodology.text, '岗位方法')
  assert.throws(() => act({ op: 'import', bundle, counts }), /重新预览/)
  edit(
    rows().find((r) => r.copy),
    { text: '新内容' },
  )
  edit(rows().find((r) => r.copy))
  assert.equal(rows().length, 7)
})
test('岗位方法保留适用范围，技能变更重置试用，存档编辑不篡改原始记录', (t) => {
  const { rows, edit, org, reopen } = setup(t)
  const first = (kind) => rows().find((r) => r.kind === kind)
  const project = rows().find((r) => r.kind === 'methodology' && r.project)
  edit(project, { text: '只在本项目验证' })
  assert.throws(() => edit(project, { text: '过期覆盖' }), /变化/)
  assert.throws(() => edit(first('methodology'), { text: '所有岗位必须执行' }), /组织规则/)
  edit(first('method'), { how: '交叉验证' })
  edit(first('history'), { lesson: '新的整理' })
  edit(first('dialogue'), { text: '存档摘录' })
  reopen()
  const book = org().books[org().roles[0].id]
  assert.equal(book.methodology.version, 5)
  assert.equal(book.projects.p.methodology.version, 3)
  assert.deepEqual(book.projects.p.methodology.requires, ['db'])
  assert.equal(book.projects.p.editions[0].text, '项目限定')
  const skill = book.methods[0]
  assert(
    skill.id !== 'id' &&
      skill.version === 5 &&
      skill.candidate &&
      skill.verified === 0 &&
      !skill.crossProject &&
      !skill.proof,
  )
  assert.equal(book.history[0].lesson, '验收心得')
  assert.equal(first('history').data.lesson, '新的整理')
  assert.equal(org().dialogue[0].reply, '原始答复')
  assert.equal(first('dialogue').data.text, '存档摘录')
  edit(first('history'))
  assert.equal(org().books[org().roles[0].id].history.length, 1)
})

test('批量操作先核对整组选项，过期项、重复键和未确认操作均不部分删除', (t) => {
  const { rows, act, reopen } = setup(t)
  const entries = rows().map((row) => ({ key: row.key, version: row.version, before: materialData(row) }))
  const remove = { op: 'delete', confirm: true, entries }
  assert.throws(() => act({ ...remove, confirm: false }), /确认/)
  assert.throws(() => act({ ...remove, entries: [...entries, entries[0]] }), /变化/)
  assert.throws(() => act({ ...remove, entries: [...entries, { key: 'another-org' }] }), /变化/)
  assert.equal(rows().length, 6)
  act({ ...remove, entries: entries.filter((_, i) => i !== 1) })
  reopen()
  assert.equal(rows().length, 1)
  assert.equal(rows()[0].data.text, '项目限定')
})

test('同一时刻的多条 Skill 和复盘保留各自身份，对话带引用但不带会话地址', () => {
  const when = { phase: 'work', project: 'p', last: 42, when: '交付', how: '检查', verify: '回放' }
  const o = {
    id: 'o',
    name: '组',
    roles: [{ id: 'r', title: '研发' }],
    books: {
      r: {
        methods: [
          { ...when, id: 'a' },
          { ...when, id: 'b' },
        ],
        history: Array.from({ length: 2 }, () => ({
          job: 'one',
          phase: 'work',
          at: 42,
          lesson: '同一问题',
        })),
      },
    },
    dialogue: [
      {
        id: 'message',
        at: 10,
        text: '',
        annotations: [{ text: '引用内容', annotation: '我的批注', source: { turnId: 'secret' } }],
      },
    ],
  }
  const b = materialBundle(o, materials(o, [], []))
  assert.deepEqual(importCounts(previewMaterials(b, [])), { new: 5, duplicate: 0, conflict: 0 })
  assert.deepEqual(importCounts(previewMaterials(b, b.items)), { new: 0, duplicate: 5, conflict: 0 })
  assert.match(b.items.at(-1).data.text, /我的批注/)
  assert(!JSON.stringify(b).includes('secret'))
})

test('不能借资料编辑或混合删除绕过争议状态和在途任务保护', async (t) => {
  const { state } = setup(t)
  const s = structuredClone(state()),
    o = s.orgs[0]
  const { changeMaterial } = await import('../plugins/codex-council/lib/material-actions.mjs')
  const book = o.books[o.roles[0].id]
  book.methods[0].disputed = true
  const rows = materials(o, s.projects, s.jobs)
  const entry = (r) => ({ key: r.key, version: r.version, before: materialData(r) })
  const skill = rows.find((x) => x.kind === 'method')
  assert.throws(
    () => changeMaterial(s, o, { op: 'edit', ...entry(skill), data: { ...skill.data, how: '替换' } }),
    /争议/,
  )
  s.jobs.push({ org: o.id, status: 'running' })
  assert.throws(
    () => changeMaterial(s, o, { op: 'delete', confirm: true, entries: rows.reverse().map(entry) }),
    /组织的任务/,
  )
  assert.equal(o.dialogue.length, 1)
  assert.equal(book.methods[0].disputed, true)
})
