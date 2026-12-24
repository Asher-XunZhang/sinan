import { chain, check } from './domain.mjs'

// Consultation is limited to the common reporting tree or direct peers.
export async function arbitrate(parties, decide, consult, excluded) {
  const lines = parties.map(({ roles, id }) => chain({ roles }, id).slice(1))
  const judges = lines[0].filter(
    (r) => r.id !== excluded && lines.every((line) => line.some((x) => x.id === r.id)),
  )
  check(judges.length, '各方意见不同，且没有可独立裁决的共同上级。')
  const staff = parties[0].roles
  for (const judge of judges) {
    const advisors = staff.filter(
      (r) =>
        r.id !== judge.id &&
        r.id !== excluded &&
        !parties.some((p) => p.id === r.id) &&
        parties.every((p) => {
          const x = p.roles.find((t) => t.id === r.id),
            leader = p.roles.find((t) => t.id === judge.id)
          return (
            x &&
            leader &&
            chain({ roles: p.roles }, x.id).some((a) => a.id === judge.id || a.parent === leader.parent)
          )
        }),
    )
    const menu = advisors.map((r, i) => ({
      id: 'ASK' + (i + 1),
      text:
        '咨询' +
        r.title +
        '（' +
        (r.parent === judge.parent ? '同级' : '协作岗位') +
        '），请在理由中提出具体问题。',
      role: r,
    }))
    const up = {
      id: 'UP',
      text:
        judge === judges.at(-1)
          ? '仍无法解决，明确说明需要用户决定的问题。'
          : '本级无法解决，说明原因，逐级上报。',
    }
    const first = await decide(judge, [...menu, up])
    const advisor = menu.find((x) => x.id === first.id)
    let result = first
    if (advisor) {
      await consult(advisor.role, judge)
      result = await decide(judge, [up])
    }
    if (result.id !== 'UP') return { judge, result }
  }
  throw Error('各级主管仍未能解决分歧，请用户决定。')
}
