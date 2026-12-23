import React from 'react'
import { phases } from './common'
const states = {
  pending: '待评估',
  evaluated: '已复验',
  applied: '已采纳',
  rejected: '已驳回',
  reverted: '已回退',
  active: '已启用',
  trial: '试用中',
  withdrawn: '已撤回',
}
const choices = {
  adopt: '采纳',
  split: '拆分场景',
  reject: '驳回',
  wait: '继续观察',
  retry: '重新评估',
  undo: '回退',
  evaluate: '复验',
  apply: '采纳',
}
const name = (projects, id) =>
  !id
    ? '岗位通用'
    : id === '@pending'
      ? '未绑定项目'
      : projects.find((p) => p.id === id)?.name || '历史项目'
const short = (id) => id?.slice(0, 8)
function Button({ run, children }) {
  return (
    <button className="textlink" type="button" onClick={run}>
      {children}
    </button>
  )
}
export function Handbook({ o, role, book, projects, jobs, act }) {
  const id = role.id,
    org = o.principles
  const changes = book?.reviews || []
  const last = jobs.find((j) => j.org === o.id && j.steps.some((t) => t.actor === id && t.guidance?.length))
  const methods = [['', book], ...Object.entries(book?.projects || {})]
  return (
    <section className="handbook">
      <details>
        <summary>方法论与生效范围 · {short(o.capabilityVersions?.[id]) || '初始版'}</summary>
        <p>
          方法论是岗位从实践与复盘中形成的判断方法。它能复用、验证和修订，同岗实例共享。按任务需要关注问题定义、分析思路、决策原则、执行策略、风险意识、验证原则、自我改进和适用边界。
        </p>
        <p>
          职责界定分工，技能说明步骤与核验。经验提供证据，项目知识提供事实。Harness
          规定硬性约束与验收，计划安排本次工作，元提示词指导生成和优化。项目约定优先，方法论不授予权限。
        </p>
        {last && (
          <>
            <b>最近使用 · {last.projectName || short(last.id)}</b>
            {[
              ...new Set(
                last.steps
                  .filter((x) => x.actor === id && x.guidance?.length)
                  .map(
                    (x) =>
                      (phases[x.phase] || x.phase) +
                      ' · ' +
                      x.guidance
                        .map(
                          (m) =>
                            m.level +
                            ' v' +
                            m.version +
                            (m.requires?.length ? '（' + m.requires.join('、') + '）' : ''),
                        )
                        .join('、'),
                  ),
              ),
            ].map((x) => (
              <p key={x}>{x}</p>
            ))}
          </>
        )}
        {jobs
          .filter((j) => j.org === o.id && j.capabilityOmissions?.some((x) => x.actor === id))
          .slice(0, 3)
          .map((j) => (
            <p key={j.id}>
              {j.projectName} · 未加载 ·{' '}
              {j.capabilityOmissions
                .filter((x) => x.actor === id)
                .map((x) => x.reason)
                .join('、')}
            </p>
          ))}
      </details>
      {org && (
        <details>
          <summary>
            组织原则 · {org.current?.version ? '第 ' + org.current.version + ' 版' : '待采纳'}
          </summary>
          <p>{org.current?.text}</p>
          {org.reviews.map((x) => {
            const decide = (operation) => act({ type: 'decidePrinciple', proposal: x.id, operation })
            return (
              <article key={x.id}>
                <b>
                  {states[x.state]} · {x.votes.filter((v) => v.approve).length}/{x.votes.length} 票
                </b>
                <p>{x.text}</p>
                <p>反例 · {x.counterexample}</p>
                <p>
                  验证 · {x.verified} · {x.sources.map(short).join('、')}
                </p>
                {x.state === 'pending' && (
                  <>
                    <Button run={() => decide('apply')}>采纳</Button>
                    <Button run={() => decide('reject')}>驳回</Button>
                  </>
                )}
                {x.state === 'applied' && org.current?.version === x.published && (
                  <Button run={() => decide('undo')}>回退</Button>
                )}
              </article>
            )
          })}
        </details>
      )}
      {methods.map(([project, b]) => {
        const m = b?.methodology
        if (!m && project) return null
        const label = project ? name(projects, project) + ' · 项目方法论' : '岗位方法论'
        return (
          <details key={project} open={!project}>
            <summary>
              {label}
              {m ? ' · 第 ' + m.version + ' 版' : ''}
            </summary>
            <p>{m?.text || '还没有通用方法论。角色会根据实践记录修订自己的判断方法。'}</p>
            {m && (
              <small>
                {m.phases?.map((k) => phases[k]).join('、')} {m.requires?.join('、')}{' '}
                {m.job && '任务 ' + short(m.job)} {m.evidence?.step && '步骤 ' + m.evidence.step}{' '}
                {m.origin?.number && '实例 #' + m.origin.number}{' '}
                {m.restored && '恢复自第 ' + m.restored + ' 版'} {m.evidence?.reason}
              </small>
            )}
            {m && role.parent && b.editions?.length > 0 && (
              <Button run={() => act({ type: 'rollbackMethod', id, project, version: m.version })}>
                回退到第 {b.editions.at(-1).version} 版
              </Button>
            )}
          </details>
        )
      })}
      {changes.length > 0 && (
        <details>
          <summary>
            修改分歧 · {changes.filter((x) => ['pending', 'evaluated'].includes(x.state)).length} 项待处理
          </summary>
          {changes.map((row) => {
            const run = (operation) =>
              act({ type: 'resolveCapability', id, proposal: row.id, revision: row.revision, operation })
            const a = row.assessment
            return (
              <article key={row.id}>
                <b>
                  {states[row.state]} · {row.reason}
                </b>
                <p>
                  {name(projects, row.value.project)} · {row.value.when} {row.value.how || row.value.text}
                </p>
                {row.origins.map((x, i) => (
                  <p key={i}>
                    基线 {short(x.base) || '未记录'} · 任务 {short(x.job)} {x.number && '实例 #' + x.number}{' '}
                    {phases[x.phase]} {x.evidence?.step && '步骤 ' + x.evidence.step}
                  </p>
                ))}
                {a && (
                  <p>
                    复验 · {short(a.job)} · {choices[a.choice]} {a.when} · {a.reason}
                  </p>
                )}
                {row.history.map((x, i) => (
                  <small key={i}>
                    {choices[x.operation]} {x.reason}　
                  </small>
                ))}
                {role.parent && (
                  <div>
                    {row.state === 'evaluated' && ['adopt', 'split'].includes(a?.choice) && (
                      <Button run={() => run('apply')}>采纳复验建议</Button>
                    )}
                    {row.state === 'applied' ? (
                      <Button run={() => run('undo')}>回退</Button>
                    ) : (
                      <>
                        <Button run={() => run('retry')}>下次复盘重评</Button>
                        {row.state !== 'rejected' && <Button run={() => run('reject')}>驳回</Button>}
                      </>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </details>
      )}
    </section>
  )
}
export function Share({ role, m, projects, act }) {
  const sh = m.share
  if (role.parent && m.project === '@pending' && !m.disabled && !m.previous && !m.replacedBy)
    return (
      <details className="handbook">
        <summary>选择试用项目</summary>
        <p>仅在选定项目的新任务中试用。</p>
        {projects.map((p) => (
          <Button
            key={p.id}
            run={() => act({ type: 'bindSkill', id: role.id, method: m.id, project: p.id })}
          >
            {p.name}
          </Button>
        ))}
      </details>
    )
  if (m.legacyShare && !sh) return <p>旧版跨项目记录缺少异地验证，仅保留原项目使用。</p>
  if (!role.parent || !sh) return null
  const c = sh.content
  return (
    <details className="handbook">
      <summary>跨项目提炼稿 · {c.requires.join('、')}</summary>
      <p>
        来源 · {name(projects, m.project)} · {short(sh.source.job)}
        。确认下方内容不含私有资料后，再选择允许试用的项目。只在下次匹配的任务中提供。
      </p>
      <p>
        {c.principle && <strong>{c.principle} · </strong>}
        {c.when} · {c.how} · {c.verify}
      </p>
      <p>
        排除 · {c.avoid} {c.excludes.join('、')} {c.write ? '需可写' : ''}
      </p>
      {projects
        .filter((p) => p.id !== m.project)
        .map((p) => {
          const t = sh.targets[p.id],
            active = ['trial', 'active'].includes(t?.state)
          return (
            <div key={p.id}>
              <b>
                {p.name} · {states[t?.state] || '未授权'}
              </b>
              {t && (
                <p>
                  {t.passes.length} 项通过 · {t.reason || '等待独立复核'}{' '}
                  {t.passes.at(-1)?.minimum && ' · 至少 ' + t.passes.at(-1).minimum + ' 项'}
                </p>
              )}
              {(active || (!m.disabled && !m.replacedBy && !m.candidate)) && (
                <Button
                  run={() =>
                    act({
                      type: 'transferSkill',
                      operation: active ? 'withdraw' : 'trial',
                      id: role.id,
                      method: m.id,
                      share: sh.id,
                      target: p.id,
                      grant: t?.grant || '',
                    })
                  }
                >
                  {active ? '撤回共享' : '允许试用'}
                </Button>
              )}
            </div>
          )
        })}
    </details>
  )
}
