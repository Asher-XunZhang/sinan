import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
const turnFile = (id) => join(process.env.COUNCIL_HOME || process.env.HOME, 'qa-turn-' + id)
// A deterministic Codex app-server for the UI fixture. The first work turn
// stays open until the original thread and turn receive a matching steer.
if (process.argv.includes('exec') && process.argv.includes('shell_tool')) {
  const schema = JSON.parse(readFileSync(process.argv[process.argv.indexOf('--output-schema') + 1]))
  const fixture = {
    派工: '写作岗',
    复核: 'blocked',
    等待: '等待',
    汇报: 'blocked',
    放行: '启动',
    交接: '核对新版本',
    回执: '先查回执',
    资料: '列为待验证',
    摘要: '修复完成，8 项通过，生产未验证',
  }
  const result = schema.properties.preferences && schema.properties.decision
    ? { decision: 'pause', goal: '核对交付标准', progress: '待核实', next: '等待用户确认',
        preferences: '键盘操作', constraints: '保留导航', verification: '待检查' }
    : schema.properties.criteria
    ? {
        criteria: Object.fromEntries(
          Object.keys(schema.properties.criteria.properties).map((k) => [
            k,
            { test: '验收' + k, required: true },
          ]),
        ),
      }
    : schema.properties.answers
      ? { answers: { ...fixture } }
      : {
          context: ['task1'],
          summary: ['result0', 'evidence0', 'gaps0'],
          dispatch: ['criteria0', 'focus0', 'split0'],
          review: ['verify0', 'method0'],
          report: ['facts0', 'next0'],
          instruction: '',
          reason: '合并同轮的重复目标。',
        }
  writeFileSync(process.argv[process.argv.indexOf('-o') + 1], JSON.stringify(result))
  process.exit(0)
}
if (!process.argv.includes('app-server')) process.exit(1)
const emit = (value) => console.log(JSON.stringify(value))
const current = new Map()
let steered = false
const callbacks = new Map()
function ask(method, p, turnId, extra, then) {
  const id = randomUUID()
  callbacks.set(id, then)
  emit({ id, method, params: { turnId, threadId: p.threadId, itemId: id, ...extra } })
}
function finish(threadId, result) {
  const turn = current.get(threadId)
  emit({
    method: 'turn/completed',
    params: {
      threadId,
      turn: {
        id: turn,
        status: 'completed',
        items: [{ type: 'agentMessage', phase: 'final_answer', text: JSON.stringify(result) }],
      },
    },
  })
  current.delete(threadId)
}
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params: p, result: response } = JSON.parse(line)
  if (id === undefined) continue
  const ok = (result) => emit({ id, result })
  if (!method && callbacks.has(id)) {
    callbacks.get(id)(response)
    callbacks.delete(id)
    continue
  }
  if (method === 'account/read')
    ok({ account: { type: 'chatgpt', email: 'alice@example.com', planType: 'plus' } })
  else if (method === 'account/login/start')
    ok({ type: 'chatgpt', loginId: 'fixture', authUrl: 'https://auth.openai.com/fixture' })
  else if (method === 'thread/list')
    ok({
      data: Array.from({ length: 6 }, (_, i) => ({
        id: randomUUID(),
        name: '研发讨论 ' + i,
        cwd: join(process.env.HOME, 'Projects', '研发 02'),
        updatedAt: 1763300000 + i,
      })),
    })
  else if (method === 'thread/start') ok({ thread: { id: randomUUID() } })
  else if (method === 'thread/resume') ok({ thread: { id: p.threadId } })
  else if (method === 'thread/turns/list')
    ok({
      data: [
        {
          id: existsSync(turnFile(p.threadId))
            ? readFileSync(turnFile(p.threadId), 'utf8')
            : 'previous-turn',
          status: 'completed',
          items: [
            { type: 'userMessage', content: [{ type: 'text', text: '核对交付标准' }] },
            {
              type: 'commandExecution',
              id: 'run',
              command: 'npm test',
              aggregatedOutput: '归档测试已通过',
              exitCode: 0,
              durationMs: 145,
              status: 'completed',
            },
          ],
        },
      ],
    })
  else if (method === 'turn/start') {
    const turnId = randomUUID()
    if (process.env.COUNCIL_HOME) writeFileSync(turnFile(p.threadId), turnId)
    current.set(p.threadId, turnId)
    ok({ turn: { id: turnId } })
    if (p.outputSchema.properties.methods && !p.outputSchema.properties.roster) {
      const isChief = p.input[0].text.includes('你是首席执行官')
      finish(p.threadId, {
        summary: '逐项核对验收标准',
        methodology: { text: '用可验证的标准界定问题，再从最小案例开始。', source: 'T1' },
        ruleReview: { action: 'keep', reason: '没有共同规则需要调整。', source: '', before: '', text: '' },
        methods: [
          {
            phase: isChief ? 'report' : 'work',
            when: '需要交付时',
            avoid: '',
            how: '核对标准',
            verify: '逐项记录',
            source: 'T1',
            revise: '',
          },
        ],
      })
    } else if (p.outputSchema.properties.receipt)
      finish(p.threadId, { receipt: '指令已收到，正在协调', handoffs: [] })
    else if (p.outputSchema.properties.decision?.enum?.includes('once'))
      finish(p.threadId, { decision: 'once', reason: '只需本次交接约定。' })
    else if (p.outputSchema.properties.route) {
      const text = p.input[0].text.split('本次消息：').at(-1)
      const context = JSON.parse(
        p.input[0].text
          .split('\n')
          .find((x) => x.startsWith('资料 '))
          .slice(3),
      )
      if (text === '检查本轮附件') {
        const image = p.input.find((x) => x.type === 'localImage')
        const ok =
          image && p.input[1].text.includes('输入样本975') && p.input[1].text.includes('检查要求.txt')
        finish(p.threadId, {
          route: 'answer',
          answer: ok ? '收到图像和检查要求' : '附件不完整',
          evidence: '',
        })
        continue
      }
      if (text.startsWith('回执选项测试')) {
        finish(p.threadId, {
          route: 'clarify',
          answer: text + '选哪个？',
          options: ['白鹭', '星河'],
          questions: [],
        })
        continue
      }
      if (text.startsWith('自选演示项目')) {
        finish(p.threadId, {
          route: 'confirm',
          assignee: context.candidates[0].id,
          reason: '确认目标目录。',
          questions: [],
          answer: '请选择独立项目或已有项目。',
          evidence: '',
        })
        continue
      }
      if (text.includes('先向我确认')) {
        finish(p.threadId, {
          route: 'confirm',
          assignee: context.candidates[0].id,
          reason: '核对预约要求。',
          questions: ['起止时间是什么？'],
          answer: '确认操作前请补充时间。',
          evidence: '',
        })
        continue
      }
      if (text === '请写入组织规则，交付附数据来源') {
        finish(p.threadId, { route: 'rule', answer: '交付时附上数据来源。', evidence: text, questions: [] })
        continue
      }
      if (text === '检索已选会话') {
        ask(
          'item/tool/call',
          p,
          turnId,
          { tool: 'sinan_search_history', arguments: { query: '交付标准', offset: 0 } },
          (response) => {
            const hits = JSON.parse(response.contentItems[0].text).matches
            finish(p.threadId, {
              route: 'answer',
              answer: '命中 ' + hits.length + ' 条授权会话',
              historyKeys: [hits[0].key, hits[0].key, 'R999'],
              evidence: '',
            })
          },
        )
        continue
      }
      if (text.includes('<response-annotations>')) {
        finish(p.threadId, { route: 'answer', answer: '已收到选文与批注', evidence: '' })
        continue
      }
      const route =
        text === '新建检查任务'
          ? p.outputSchema.properties.route.enum.includes('assign') && context.project
            ? 'assign'
            : 'confirm'
          : text === '先检查文档'
            ? 'direct'
            : 'answer'
      const prefix = '正在核对清单\n\n1. **交付质量**：提前明确验收标准。\n2. **协作'
      const answer =
        prefix +
        '效率**：核对 `README` 和 [说明](https://example.org/)。\n\n| 状态 |\n| --- |\n| 已核对 |\n\n```txt\n**原样保留**\n```\n\n<img src=x> ![插图](<资料/进展 图.png>) [检查文件](<资料/检查 记录.txt>) [网页](资料/页面.html) [说明文档](资料/说明.md) [缺少的文件](不存在.txt) [不可执行](javascript:alert(1))'
      const result = { route, answer, evidence: route === 'answer' ? '' : text }
      if (route === 'assign' || route === 'confirm') {
        result.questions = []
        result.assignee = context.candidates.find((r) => r.title === '运营总监').id
        result.reason = '由运营岗位核对交付清单。'
      }
      if (route === 'answer') {
        if (text === '进展如何？' && existsSync(turnFile('stream-check'))) {
          const context = { threadId: p.threadId, turnId }
          const operation = {
            id: 'history-01',
            type: 'dynamicToolCall',
            tool: 'sinan_search_history',
            arguments: { query: 'never-echo' },
          }
          emit({
            method: 'item/started',
            params: { ...context, item: { ...operation, status: 'inProgress' } },
          })
          const item = { type: 'agentMessage', phase: 'commentary', id: 'announced' }
          emit({ method: 'item/started', params: { ...context, item } })
          const tell = (delta) =>
            emit({ method: 'item/agentMessage/delta', params: { ...context, itemId: item.id, delta } })
          tell('正在核对项目目录')
          for (let n = 0; n < 300 && !existsSync(turnFile('stream-continue')); n++)
            await new Promise((done) => setTimeout(done, 50))
          emit({
            method: 'item/completed',
            params: {
              ...context,
              item: {
                ...operation,
                status: 'completed',
                success: true,
                contentItems: [{ text: 'private-result' }],
              },
            },
          })
          tell('和交付清单。')
          for (let n = 0; n < 300 && !existsSync(turnFile('stream-finish')); n++)
            await new Promise((done) => setTimeout(done, 50))
          emit({
            method: 'item/completed',
            params: { ...context, item: { ...item, text: '正在核对项目目录和交付清单。' } },
          })
        }
        const delta = (delta) =>
          emit({
            method: 'item/agentMessage/delta',
            params: { threadId: p.threadId, turnId, itemId: turnId, delta },
          })
        const json = JSON.stringify(result)
        const split = json.indexOf('效率**')
        delta(json.slice(0, split))
        setTimeout(() => {
          delta(json.slice(split))
          finish(p.threadId, result)
        }, 1300)
      } else finish(p.threadId, result)
    } else if (p.outputSchema.properties.decision) {
      const text = p.input[0].text.split('用户本次请求：').at(-1)
      const decision = text.startsWith('终止旧方案')
        ? 'replace'
        : text.includes('追加')
          ? 'append'
          : text.includes('进度')
            ? 'answer'
            : 'adjust'
      finish(p.threadId, {
        decision,
        topic: '核对交付',
        order: decision === 'replace' ? '改为检查交付日期' : text,
        reply: '已核对当前安排',
        evidence: text,
        coordination: false,
        assignments: [],
      })
    } else if (p.outputSchema.properties.answer)
      finish(p.threadId, { answer: p.sandboxPolicy.type === 'readOnly' ? '正在核对清单' : '权限异常' })
    else if (steered)
      finish(p.threadId, {
        status: 'done',
        summary: '核验完成',
        entries: [],
        ...(p.outputSchema.properties.evidence?.type === 'object'
          ? { evidence: { source: '本次文档', verified: '逐项核对', gaps: '' } }
          : {}),
        ...(p.outputSchema.properties.coverage
          ? {
              lessonSignal: '',
              coverage: Object.fromEntries(
                Object.keys(p.outputSchema.properties.coverage.properties).map((k) => [
                  k,
                  { status: 'pass', evidence: '已验证' + k },
                ]),
              ),
            }
          : {}),
        ...(p.outputSchema.properties.checks
          ? { checks: { mode: 'targeted', method: '核对变更与原件', verified: '文件内容一致', gaps: '' } }
          : {}),
      })
    else {
      const context = { threadId: p.threadId, turnId }
      const command = {
        type: 'commandExecution',
        id: 'run',
        command: 'npm test',
        cwd: p.cwd,
        status: 'inProgress',
      }
      emit({ method: 'item/started', params: { ...context, item: command } })
      emit({
        method: 'item/commandExecution/outputDelta',
        params: { ...context, itemId: command.id, delta: '检查文档结构…' },
      })
      emit({
        method: 'item/completed',
        params: {
          ...context,
          item: {
            type: 'fileChange',
            id: 'patch',
            status: 'completed',
            changes: [{ path: '资料/检查 记录.txt', kind: { type: 'update' } }],
          },
        },
      })
      emit({
        method: 'item/completed',
        params: {
          turnId,
          threadId: p.threadId,
          item: { phase: 'commentary', type: 'agentMessage', text: '正在准备交付' },
        },
      })
    }
  } else if (method === 'turn/interrupt') {
    ok({})
    emit({
      method: 'turn/completed',
      params: { threadId: p.threadId, turn: { id: p.turnId, status: 'interrupted' } },
    })
    current.delete(p.threadId)
  } else if (method === 'turn/steer') {
    if (current.get(p.threadId) === p.expectedTurnId && p.input[0].text.includes('测试原生确认')) {
      ok({ turnId: p.expectedTurnId })
      ask(
        'item/tool/requestUserInput',
        p,
        p.expectedTurnId,
        {
          questions: [
            {
              id: 'scope',
              question: '核查哪份文档？',
              options: [{ label: '安装手册', description: '只读' }],
            },
          ],
        },
        (response) => {
          if (response?.answers.scope.answers[0] === '安装手册')
            ask(
              'item/commandExecution/requestApproval',
              p,
              p.expectedTurnId,
              { command: 'echo sample', reason: '测试命令' },
              (decision) => {
                if (decision?.decision === 'decline')
                  emit({
                    method: 'item/completed',
                    params: {
                      threadId: p.threadId,
                      turnId: p.expectedTurnId,
                      item: { phase: 'commentary', type: 'agentMessage', text: '已收到拒绝决定' },
                    },
                  })
              },
            )
        },
      )
    } else if (current.get(p.threadId) === p.expectedTurnId && p.input[0].text.includes('向团队下发指示'))
      ok({ turnId: p.expectedTurnId })
    else if (
      !p.expectedTurnId ||
      current.get(p.threadId) !== p.expectedTurnId ||
      !p.input[0].text.includes('先检查文档')
    )
      emit({ id, error: { message: 'wrong turn or instruction' } })
    else {
      ok({ turnId: p.expectedTurnId })
      steered = true
      finish(p.threadId, { status: 'done', summary: '已按要求先检查文档' })
    }
  } else ok({})
}
