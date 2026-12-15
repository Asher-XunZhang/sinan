import { chain, check } from './domain.mjs'

// Arbitration follows the direct tree. Rank permits consultation, never authority.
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
        r.rank >= judge.rank &&
        !parties.some((p) => p.id === r.id) &&
        parties.every((p) => p.roles.some((x) => x.id === r.id && x.rank >= judge.rank)),
    )
    const menu = advisors.map((r, i) => ({
      id: 'ASK' + (i + 1),
      text:
        '咨询' +
        r.title +
        '（' +
        (r.rank === judge.rank ? '同级' : '下级') +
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
