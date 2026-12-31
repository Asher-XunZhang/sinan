// Generate the public walkthrough from an isolated, synthetic organization.
// No user browser data, project folders, real task transcripts or model calls.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { change, claim, finish } from '../plugins/codex-council/lib/domain.mjs'
import { decideTeam } from '../plugins/codex-council/lib/team.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { PNG } from 'pngjs'
import gifenc from 'gifenc'
import assert from 'node:assert/strict'
const { GIFEncoder, quantize, applyPalette } = gifenc

export async function record(ctx, url, example) {
  const page = await ctx.newPage()
  const out = 'docs/media'
  mkdirSync(out, { recursive: true })
  const org = example.orgs[0]
  const worker = org.roles[4]
  const at = new Date(2026, 1, 16, 10, 30).getTime()
  org.books = {
    [worker.id]: {
      duty: worker.duty,
      runs: 4,
      blocked: 0,
      history: [
        {
          phase: 'work',
          next: '请求返回成功后，再核对实际返回内容。',
          reused: 'example',
          grade: 'passed',
          tokens: 3800,
          economy: {
            baseline: 4200,
            samples: 2,
            next: '一次请求同时核对状态码和版本，只保留这两项证据。',
          },
          lesson: '第二次检查沿用了上次的方法，发现接口虽返回 200，版本号仍旧。刷新后核对版本，复核通过。',
          at,
          outcome: 'done',
          seconds: 36,
        },
        {
          phase: 'work',
          outcome: 'done',
          seconds: 45,
          at: at - 86400000,
          lesson: '第一次只检查状态码，漏掉了旧版本内容。',
          next: '同时核对响应里的版本号。',
          rework: true,
        },
      ],
      methods: [
        {
          id: 'example',
          version: 2,
          phase: 'work',
          crossProject: true,
          good: 3,
          bad: 0,
          verified: 2,
          when: '上线前核对服务状态',
          how: '从用户实际访问的入口发出请求，同时核对状态码和返回内容。',
          verify: '确认返回了预期数据。保留脱敏的请求样例，方便再次核验。',
        },
      ],
    },
  }
  const sessions = ['首席执行官', '研发总监', '项目经理', '前端工程师'].map((role, i) => ({
    role,
    actor: org.roles.find((x) => x.title === role).id,
    threadId: 'example-session-0' + (i + 1),
    status: 'archived',
    turns: [3, 5, 4, 2][i],
  }))
  const summary = '服务已就绪。研发和项目组共用同一份核验结果，双方都通过了验收。'
  const resolution = '由研发总监统一派给前端工程师。只执行一次，两方分别验收。'
  const info = (n, phase, summary) => ({
    role: sessions[n].role,
    actor: sessions[n].actor,
    threadId: sessions[n].threadId,
    summary,
    duration: 8000,
    phase,
  })
  const steps = [
    info(0, 'dispatch', '安排研发与项目组核对上线条件。'),
    info(1, 'dispatch', '核实服务状态。'),
    info(2, 'dispatch', '确认交付条件。'),
    info(1, 'negotiate', resolution),
    info(2, 'respond', '双方核验条件相同。'),
    info(3, 'work', '服务可正常访问，返回内容符合预期。'),
    info(1, 'review', '复核通过。'),
    info(1, 'accept', '核验通过。'),
    info(2, 'accept', '交付通过。'),
    info(0, 'report', summary),
  ]
  for (const [i, step] of steps.entries())
    step.round = 1 + steps.slice(0, i).filter((x) => x.threadId === step.threadId).length
  example.jobs = [
    {
      id: 'demo',
      org: org.id,
      projectName: '星图工作台',
      goal: '确认新版本可以上线，研发和项目组都需要核验结果。',
      source: '手动',
      created: at,
      status: 'done',
      kind: 'work',
      steps,
      sessions,
      reflectionCount: 4,
      reflections: sessions.map((s) => ({ actor: s.actor, status: 'done' })),
      conflicts: [
        {
          id: 'demo-pair',
          target: worker.title,
          status: 'agreed',
          resolution,
          requests: [
            {
              ref: 'D1',
              via: '直属',
              manager: '研发总监',
              project: '星图工作台',
              task: '核实服务入口和返回内容。',
            },
            {
              ref: 'D2',
              via: '项目管理',
              manager: '项目经理',
              project: '星图工作台',
              task: '确认版本满足发布条件。',
            },
          ],
          opinions: [
            {
              role: '研发总监',
              phase: 'negotiate',
              plan: resolution,
              reason: '两个部门要核对同一服务，一份测试记录就能满足双方需要。',
            },
            {
              role: '项目经理',
              phase: 'respond',
              plan: resolution,
              reason: '同意。使用同一份证据，可以避免重复排期。',
            },
          ],
        },
      ],
    },
  ]
  const read = (route) => route.fulfill({ json: example })
  await page.route('**/api/state', read)
  await page.route('**/api/action', async (route) => {
    const action = route.request().postDataJSON()
    if (action.type === 'teamRequest') {
      const result = change(example, action, example.models)
      const decision = decideTeam(example, action, result, {
        decision: 'replace',
        topic: '暂停发布，优先排查登录异常',
        reply: '先复现问题，再核对版本差异。',
        order: '暂停发布。先复现登录异常，核对版本差异。',
        evidence: action.text,
        coordination: true,
        assignments: [
          { role: worker.title, instruction: '复现异常并记录触发条件。' },
          { role: org.roles[5].title, instruction: '核对版本差异和接口响应。' },
        ],
      })
      finish(example, action.job, 'canceled')
      const job = claim(example, decision.next)
      job.meetings = [
        {
          id: result,
          topic: '排查次序',
          names: [worker.title, org.roles[5].title],
          status: 'confirmed',
          final: '前端先交复现步骤，后端用同一请求比对两个版本。',
          lines: [
            { role: worker.title, phase: '建议', text: '我记录复现步骤和请求编号。' },
            { role: org.roles[5].title, phase: '回应', text: '收到编号后，我比对两个版本的响应。' },
          ],
        },
      ]
      job.created = at + 120000
      job.live = [
        {
          key: 1,
          phase: 'work',
          actor: worker.id,
          role: worker.title,
          task: '核对新版与上个稳定版的差异。',
        },
        {
          key: 2,
          phase: 'work',
          actor: org.roles[5].id,
          role: org.roles[5].title,
          task: '复现登录异常，整理回归记录。',
        },
      ]
      example.seq++
      return route.fulfill({ json: { state: example, result } })
    }
    const r = await route.fetch()
    const data = await r.json()
    assert.ok(data.state, data.error)
    data.state.orgs[0].books = org.books
    data.state.jobs = example.jobs
    Object.assign(example, data.state)
    await route.fulfill({ response: r, json: data })
  })
  await page.route('**/api/briefs', (r) =>
    r.fulfill({ json: { copies: r.request().postDataJSON().texts } }),
  )
  await page.setViewportSize({ width: 1280, height: 820 })
  await page.goto(url + '/?tab=graph')
  const card = (title) => page.locator('[data-role="' + title + '"]')
  await card(worker.title).waitFor()
  await wait(550)
  let gif = GIFEncoder(),
    prior
  function save(name) {
    gif.finish()
    writeFileSync(out + '/' + name + '.gif', gif.bytes())
    console.log('Recorded ' + name)
    gif = GIFEncoder()
    prior = null
  }
  async function frame(delay) {
    const { data, width, height } = PNG.sync.read(await page.screenshot())
    const palette = quantize(data, 240)
    const indexed = applyPalette(data, palette)
    const transparentIndex = palette.length
    // Keep the cursor animation small. Refresh the entire palette on scene changes.
    const delta = !!prior && delay === 75
    if (delta)
      for (let i = 0; i < indexed.length; i++) {
        if (data.readUInt32LE(i * 4) === prior.readUInt32LE(i * 4)) indexed[i] = transparentIndex
      }
    palette.push([0, 0, 0])
    gif.writeFrame(indexed, width, height, {
      palette,
      delay,
      repeat: 0,
      dispose: 1,
      transparent: delta,
      transparentIndex,
    })
    prior = data
  }
  let x = 660,
    y = 312
  await page.evaluate(() => {
    const pointer = document.createElement('div')
    pointer.id = 'walkthrough-pointer'
    pointer.style.cssText =
      'position:fixed;z-index:999999;background:#ffca56a6;border:2px solid #ed9e32;width:26px;height:26px;transform:translate(-50%,-50%);pointer-events:none;border-radius:100%;box-shadow:0 0 0 4px #ffb84330;'
    document.body.append(pointer)
    document.addEventListener('mousemove', (e) =>
      Object.assign(pointer.style, { left: e.clientX + 'px', top: e.clientY + 'px' }),
    )
  })
  const move = async (target, n = 6) => {
    const box = await target.boundingBox()
    assert.ok(box)
    const a = x,
      b = y
    for (let i = 1; i <= n; i++) {
      const frac = (1 - Math.cos((i * Math.PI) / n)) / 2
      x = a + (box.x + box.width / 2 - a) * frac
      y = b + (box.y + box.height / 2 - b) * frac
      await page.mouse.move(x, y)
      await frame(75)
    }
  }
  const click = async (target, ms = 1250) => {
    await move(target)
    await page.mouse.click(x, y)
    await wait(300)
    await frame(ms)
  }
  await page.mouse.move(x, y)
  await frame(1500)
  await click(card('项目经理'))
  await move(card('产品总监'))
  await page.mouse.down({ button: 'right' })
  await page.mouse.up({ button: 'right' })
  await click(page.locator('.role-menu').getByText('调整关系'))
  await click(card('前端工程师'))
  await click(page.getByRole('button', { name: '保存', exact: true }))
  await wait(450)
  await frame(1650)
  save('relationships')
  // This edit persists only into the disposable test instance. Restore the
  // original org by using the console's own undo before the next scene.
  const undo = page.getByRole('button', { name: '撤销最近一次改线', exact: true })
  if (await undo.isEnabled()) await undo.click()
  await page.locator('.toast').waitFor({ state: 'hidden', timeout: 6500 })
  await frame(850)
  await click(page.getByRole('button', { name: 'CEO 办公室', exact: true }), 1850)
  await click(page.locator('.report-open[data-id="demo"]'), 650)
  await click(page.getByText('查看各方的安排和理由'), 2400)
  save('coordination')
  await page.getByText('查看各方的安排和理由').click()
  await page.getByRole('button', { name: '组织架构', exact: true }).click()
  await wait(650)
  await frame(900)
  await click(card('前端工程师'), 850)
  await click(page.locator('.manual'), 2100)
  await page.getByRole('dialog').getByText('上线前核对服务状态').waitFor()
  await click(page.getByText('复盘记录与反馈', { exact: true }), 750)
  await page.locator('.journal details').scrollIntoViewIfNeeded()
  await frame(3350)
  save('learning')
  await page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
  const task = {
    id: 'release-check',
    org: org.id,
    kind: 'work',
    project: 'example',
    projectName: '星图工作台',
    status: 'running',
    created: at + 100000,
    goal: '整理发布说明，准备上线。',
    owner: 'auto',
    source: '手动',
    steps: [],
    write: false,
    review: 'parent',
    snapshot: org.roles,
    links: org.links,
    live: [
      { key: 1, actor: worker.id, role: worker.title, phase: 'work', task: '整理新版界面变更。' },
      {
        key: 2,
        actor: org.roles[5].id,
        role: org.roles[5].title,
        phase: 'work',
        task: '汇总本次接口变更。',
      },
    ],
  }
  example.projects = [{ id: 'example', org: org.id, name: '星图工作台', owner: 'auto', review: 'parent' }]
  example.jobs.unshift(task)
  example.seq++
  await wait(3850)
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  await button('角色对话').click()
  await button('立即终止').waitFor()
  await frame(1350)
  await click(button('全体成员'), 1700)
  const input = page.getByLabel('消息内容')
  await click(input, 250)
  for (const phrase of ['停止原方案，暂停发布。', '登录出现异常，', '全员转为复现问题、核对版本差异。']) {
    await input.pressSequentially(phrase)
    await frame(430)
  }
  await frame(850)
  await click(button('发给首席执行官'), 900)
  await page.locator('.chat-goal p').filter({ hasText: '暂停发布' }).waitFor()
  await wait(500)
  await frame(2200)
  await click(page.getByText('查看讨论 · 2 条'), 2500)
  save('switch-plan')
  await page.goto('about:blank')
  await page.setViewportSize({ width: 1024, height: 1024 })
  await page.setContent(
    '<style>body{margin:0}svg{width:100%;height:100%}</style>' +
      readFileSync('plugins/codex-council/assets/compass.svg', 'utf8'),
  )
  await page.screenshot({ path: out + '/sinan.png', omitBackground: true })
  const master = readFileSync('ui/sinan.svg', 'utf8')
  await page.setContent('<style>body{margin:0}svg{display:block;width:100%;height:100%}</style>' + master)
  await page.screenshot({ path: out + '/app-icon.png' })
  const sizes = [160, 64, 32, 24, 16]
  const marks = sizes
    .map(
      (n) =>
        '<div style="width:' +
        n +
        'px;height:' +
        n +
        'px">' +
        master.replace('<rect ', '<rect rx="30" ') +
        '</div>',
    )
    .join('')
  await page.setViewportSize({ width: 492, height: 400 })
  await page.setContent(
    '<style>body{margin:0}svg{display:block;width:100%;height:100%}section{display:flex;gap:30px;height:200px;align-items:center;justify-content:center}</style><section>' +
      marks +
      '</section><section style="background:#141b22">' +
      marks +
      '</section>',
  )
  await page.screenshot({ path: out + '/sizes.png' })
  await page.close()
}
