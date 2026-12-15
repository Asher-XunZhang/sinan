// Generate the public walkthrough from an isolated, synthetic organization.
// No user browser data, project folders, real task transcripts or model calls.
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs'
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
          at,
          outcome: 'done',
          seconds: 36,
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
  await page.goto(url)
  const card = (title) => page.locator('[data-role="' + title + '"]')
  await card(worker.title).waitFor()
  await wait(550)
  const gif = GIFEncoder()
  let prior
  async function frame(delay) {
    const { data, width, height } = PNG.sync.read(await page.screenshot())
    const palette = quantize(data, 240)
    const indexed = applyPalette(data, palette)
    const transparentIndex = palette.length
    if (prior)
      for (let i = 0; i < indexed.length; i++) {
        if (data.readUInt32LE(i * 4) === prior.readUInt32LE(i * 4)) indexed[i] = transparentIndex
      }
    palette.push([0, 0, 0])
    gif.writeFrame(indexed, width, height, {
      palette,
      delay,
      repeat: 0,
      dispose: 1,
      transparent: !!prior,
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
  await frame(1150)
  // This edit persists only into the disposable test instance. Restore the
  // original org by using the console's own undo before the next scene.
  const undo = page.getByRole('button', { name: '撤销最近一次改线', exact: true })
  if (await undo.isEnabled()) await undo.click()
  await wait(500)
  await click(page.getByRole('button', { name: 'CEO 办公室', exact: true }), 1850)
  await click(page.getByText('查看各方的安排和理由'), 2400)
  await page.getByText('查看各方的安排和理由').click()
  const threadLabel = page.locator('.session-list summary')
  await click(threadLabel, 650)
  await page.locator('.session-list').scrollIntoViewIfNeeded()
  await frame(2300)
  await click(page.getByRole('button', { name: '组织架构', exact: true }), 600)
  await click(card('前端工程师'), 650)
  await click(page.locator('.manual'), 2600)
  await page.getByRole('dialog').getByText('上线前核对服务状态').waitFor()
  gif.finish()
  writeFileSync(out + '/walkthrough.gif', gif.bytes())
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
