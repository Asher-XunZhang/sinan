// Only the periodic collective review reads completed work outside the
// project. An authorized reorganization may be a prerequisite for dispatch.
export function backgroundReview(j) {
  return (
    j?.kind === 'audit' &&
    j.automatic === true &&
    !j.administrator &&
    !j.study &&
    !j.origin &&
    !j.prepares &&
    !j.directory &&
    !j.write
  )
}

// The proposer occupies one seat. Completed decisions contain one vote per
// original seat, even if the organization has changed since the vote.
export function tally(votes) {
  const votesFor = votes.filter((v) => v.approve === true).length
  const totalVotes = votes.length
  return { votesFor, totalVotes, passed: votesFor >= 2 && votesFor > totalVotes / 2 }
}

export function voteLabel({ passed, votesFor, totalVotes }) {
  return (passed ? '表决通过' : '表决未通过') + '（' + votesFor + '/' + totalVotes + ' 票赞成）'
}

// prepare() adds one change per unique candidate method after the roster
// and relationship changes. Method adoption alone also increments org.rev.
export function changesOrganization(plan) {
  return (plan?.changes?.length || 0) > (plan?.methods?.length || 0)
}

// Derive the effect from the current execution state so acceptance and undo
// also work for decisions recorded before these fields were exposed.
export function decisionFacts(event) {
  if (!event?.votes?.length) return
  return {
    ...tally(event.votes),
    organizationChanged: event.proposal === 'accepted' && !event.undone && changesOrganization(event.plan),
  }
}
