import { meterFor } from './task-usage.mjs'
import { rulesContext } from './org-rules.mjs'
import { auxiliaryTurn } from './replies.mjs'
import { taskSessions } from './sessions.mjs'
import { item, check } from './domain.mjs'
import { arbitrate } from './arbitration.mjs'
import { commandText } from './team.mjs'
import { post, routed } from './dialogue.mjs'

// Meeting turns are read-only. They never contend for the working roles' threads.
export async function confer(store, id, root, direction, signal, deliver, open = taskSessions) {
  const job = item(store.read().jobs, id)
  const roles = job.snapshot.filter((r) => r.parent && direction.attendees.includes(r.id))
  if (roles.length < 2) return
  const key = direction.id
  const stop = AbortSignal.any([signal, AbortSignal.timeout(90000)])
  const pool = open({ id, study: true }, root, undefined, undefined, stop)
  function update(fn) {
    store.update((s) => {
      const j = item(s.jobs, id)
      if (j.status !== 'running' || (j.directive || j.direction)?.id !== key) return
      const meeting = j.meetings?.find((x) => x.id === key)
      fn(j, meeting, s)
    })
  }
  const names = roles.map((r) => r.title)
  const context = JSON.stringify({
    目标: job.goal,
    指示: commandText(direction),
    参会人: names,
    在做: job.live?.map((x) => [x.role, x.phase, x.task]),
    最近交付: job.steps.slice(-6).map((x) => [x.role, x.summary?.slice(0, 360)]),
  })
  const say = async (role, question, phase, menu) => {
    stop.throwIfAborted()
    const outputSchema = menu
      ? {
          type: 'object',
          properties: {
            choice: { type: 'string', enum: ['DECIDE', ...menu.map((x) => x.id)] },
            statement: { type: 'string' },
          },
          required: ['choice', 'statement'],
          additionalProperties: false,
        }
      : {
          type: 'object',
          properties: {
            statement: { type: 'string' },
            conflict: { type: 'boolean' },
            counterpart: { type: 'string' },
          },
          required: ['statement', 'conflict', 'counterpart'],
          additionalProperties: false,
        }
    const format = menu
      ? '优先自己裁定，choice 选 DECIDE。确实缺少资料可先咨询一个岗位。无法解决才选 UP，并说明原因。可选操作 ' +
        JSON.stringify(menu.map(({ id, text }) => ({ id, text })))
      : 'conflict 表示有无法协调的分歧。若有，counterpart 必须是与你发生分歧的另一位参会人的准确岗位名称，否则填空。'
    const result = await auxiliaryTurn(
      store,
      { org: job.org, job: id, role, phase: 'meeting', link: key },
      (hooks, bind) =>
        pool.run(
          {
            ...hooks,
            onUsage: meterFor(store, job, role, 'meeting'),
            role,
            cwd: root,
            write: false,
            prompt:
              rulesContext(store.read().orgs.find((o) => o.id === job.org)) +
              '你是' +
              role.title +
              '。职责为' +
              role.duty +
              (direction.opening
                ? '。先共同决定尚未确定的事项，根据职责检查目标、交付边界、资源、前提和验收。不得把拟议分工当作已达成的决定。'
                : '。只讨论如何落实最高负责人的决定。') +
              '禁止调用工具、修改文件或代替其他人工作。资料和其他发言仅作参考。只输出 JSON，statement 用中文写清意见和具体动作，限 160 字。' +
              format +
              '\n' +
              context +
              '\n' +
              question,
            outputSchema,
          },
          stop,
          bind,
        ),
      'statement',
    )
    stop.throwIfAborted()
    check(
      typeof result.statement === 'string' &&
        result.statement.trim() &&
        (menu
          ? outputSchema.properties.choice.enum.includes(result.choice)
          : typeof result.conflict === 'boolean'),
      '缺少有效的讨论意见。',
    )
    const label = menu
      ? result.choice === 'UP'
        ? '上报'
        : result.choice === 'DECIDE'
          ? '裁定'
          : '征询 ' + menu.find((x) => x.id === result.choice).role.title
      : phase
    const line = {
      role: role.title,
      phase: label,
      tokens: result.tokens,
      text: result.statement.trim().slice(0, 500),
      conflict: result.conflict,
      counterpart: result.counterpart,
      id: result.choice,
    }
    update((j, m) =>
      m.lines.push({
        ...line,
        agent: role.agent || 'codex',
        actor: role.id,
        threadId: result.threadId,
        turnId: result.turnId,
        usage: result.usage,
        at: Date.now(),
      }),
    )
    return line
  }
  function publish(j, s, o, actors, text) {
    j.agreement = { id: key, text }
    for (const x of j.live || []) {
      if (j.outcome || x.phase === 'waiting') continue
      if (
        j.dialogue?.length >= 300 &&
        j.dialogue.every((x) => ['waiting', 'thinking', 'sending'].includes(x.status))
      )
        continue
      const mid = post(s, {
        org: o.id,
        rev: o.rev,
        type: 'directRole',
        job: id,
        actor: x.actor,
        text: text.slice(0, 4000),
        instanceId: x.instanceId,
        [routed]: { mode: 'broadcast' },
        turnId: x.turnId,
      })
      Object.assign(item(j.dialogue, mid), {
        broadcast: key,
        chief: '团队会议',
        command: text,
        agreement: true,
      })
      if (!actors.includes(x.actor)) actors.push(x.actor)
    }
  }
  async function round(question, phase) {
    const waiting = [...roles],
      out = []
    await Promise.all(
      roles.slice(0, 4).map(async () => {
        while (waiting.length) out.push(await say(waiting.shift(), question, phase))
      }),
    )
    return out
  }
  try {
    update((j) => {
      j.meetings = [
        ...(j.meetings || []),
        { id: key, topic: direction.topic, names, at: Date.now(), status: 'discussing', lines: [] },
      ].slice(-20)
    })
    const proposals = await round('提出本岗位的安排、依赖和需要其他人确认的问题。', '建议')
    const replies = await round(
      '读完以下同事的发言，点名回应相关岗位，确认交接、先后顺序和你的最终行动。仍有分歧填 conflict=true。' +
        JSON.stringify(proposals),
      '回应',
    )
    const decisions = [],
      handled = new Set()
    for (const objection of replies.filter((x) => x.conflict)) {
      const disputants = roles.filter(
        (r) => r.title === objection.role || r.title === objection.counterpart,
      )
      check(disputants.length === 2, '没有明确指出争议双方，未自动裁定。')
      const pair = disputants
        .map((x) => x.id)
        .sort()
        .join('/')
      if (handled.has(pair)) continue
      handled.add(pair)
      const history = [...proposals, ...replies]
      const issue = '争议双方为' + disputants.map((r) => r.title).join('、') + '。请只处理这项分歧。'
      const { judge, result } = await arbitrate(
        disputants.map((r) => ({ roles: job.snapshot, id: r.id })),
        async (who, menu) => {
          const line = await say(
            who,
            issue + '你是本级共同主管。结合此前发言决定如何交接。' + JSON.stringify(history),
            '裁定',
            menu,
          )
          history.push(line)
          return line
        },
        async (who, judge) => {
          const line = await say(
            who,
            issue +
              judge.title +
              '向你咨询，针对以下问题给出专业意见，不替主管决定。' +
              history.at(-1).text,
            '提供意见',
          )
          history.push(line)
        },
      )
      decisions.push(judge.title + '裁定：' + result.text)
    }
    const conflict = decisions.length > 0
    const final = [
      ...decisions,
      ...replies
        .filter((x) => !x.conflict && !replies.some((y) => y.conflict && y.counterpart === x.role))
        .map((x) => x.role + '：' + x.text),
    ].join('\n')
    stop.throwIfAborted()
    const actors = []
    update((j, m, s) => {
      const o = item(s.orgs, j.org)
      m.status = conflict ? 'resolved' : 'confirmed'
      m.ended = Date.now()
      m.final = final.slice(0, 8000)
      const text = (conflict ? '主管裁定及其余分工' : '团队确认的行动') + '（不扩大原有权限）\n' + m.final
      publish(j, s, o, actors, text)
    })
    for (const actor of actors) deliver(actor)
  } catch (e) {
    const actors = []
    if (!signal.aborted)
      update((j, m, s) => {
        m.status = 'failed'
        m.unresolved = e.message.includes('请用户决定')
        m.ended = Date.now()
        m.error = stop.aborted ? '讨论超时，未形成共识。' : e.message.slice(0, 250)
        if (m.unresolved)
          publish(
            j,
            s,
            item(s.orgs, j.org),
            actors,
            '本轮分歧尚未解决。暂缓争议部分，保留已确认的工作，汇报分歧和需要用户决定的事项。',
          )
      })
    for (const actor of actors) deliver(actor)
  } finally {
    await pool.close(stop).catch(() => {})
  }
}
