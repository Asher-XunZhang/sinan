import { reconcileOffice } from './prompt-lead.mjs'
import { stopPoints } from './resumption.mjs'
import { preserveTurn } from './progress.mjs'
import { migrateRules } from './org-rules.mjs'
import { indexStudy } from './study.mjs'
import { persistence } from './persistence.mjs'
import { seed, trim } from './domain.mjs'
import { endOrders } from './dialogue.mjs'
import { currentOrgName, uniqueOrgName } from './templates.mjs'
import { loadTree } from './relations.mjs'

export function openStore(home, models) {
  return persistence(
    home,
    () => seed(models),
    trim,
    (d) => {
      if (!d.companyNameMigrated) {
        for (const o of d.orgs) {
          reconcileOffice(o)
          const name = currentOrgName(o.template, o.name)
          if (name !== o.name) o.name = uniqueOrgName(d.orgs, name)
        }
        d.companyNameMigrated = true
      }
      for (const o of d.orgs) {
        // Before project isolation limits could come from the model or the old
        // editor default. Keep the original decisions and step receipts intact.
        for (const role of o.roles) if (role.limitSource !== 'user') delete role.instanceLimit
        o.links ??= []
        if (!d.historySourcesMigrated && !o.sources) {
          const previous = d.jobs
            .filter((j) => j.org === o.id && j.study && j.status === 'done')
            .flatMap((j) => j.study.threads)
          if (previous.length) o.sources = [...new Map(previous.map((t) => [t.id, t])).values()]
        }
        if (!o.studyHistory) {
          for (const job of d.jobs
            .filter((j) => j.org === o.id && j.study && j.status === 'done')
            .sort((a, b) => a.ended - b.ended))
            indexStudy(o, job)
        }
        if (o.promptOffice?.run?.state === 'running') {
          delete o.promptOffice.run
          o.promptOffice.generation++
          o.promptOffice.last = {
            at: Date.now(),
            failed: true,
            message: '服务中断，保留原提示词。可手动重试。',
          }
        }
        for (const b of Object.values(o.books || {}))
          for (const m of b.methods || [])
            if (m.crossProject) {
              m.crossProject = false
              m.legacyShare = true
            }
        migrateRules(o)
        loadTree(o)
      }
      d.historySourcesMigrated = true
      for (const scope of [...d.orgs, ...d.jobs]) {
        for (const parent of [scope, ...(scope.dialogue || [])])
          for (const turn of parent.publicTurns || [])
            if (turn.active) Object.assign(turn, { active: false, interrupted: true })
        for (const m of scope.dialogue || [])
          if (m.status === 'thinking')
            Object.assign(m, { status: 'failed', error: '服务已重启，请重新提问。' })
      }
      for (const p of d.projects) {
        p.manager ??= null
        p.priority ??= 1
      }
      for (const j of d.jobs)
        if (['running', 'stopping'].includes(j.status)) {
          // Only an interrupted working turn is eligible for manual recovery after unlock.
          if (j.kind === 'work' && j.status === 'running' && !j.outcome) j.recoverable = true
          if (j.kind === 'work' && j.live?.length && !j.stoppedAt?.length) j.stoppedAt = stopPoints(j, true)
          j.status = 'interrupted'
          for (const w of j.instances || [])
            if (!w.ended) Object.assign(w, { status: 'interrupted', ended: Date.now() })
          endOrders(j)
          for (const session of j.sessions || [])
            if (session.status === 'open') session.status = 'interrupted'
          for (const stage of j.live || []) preserveTurn(j, stage)
          j.live = []
          for (const c of j.conflicts || [])
            if (c.status === 'discussing')
              Object.assign(c, { status: 'interrupted', resolution: '服务中断，未完成协商。' })
          j.message = '服务中断，未自动重跑。请核实旧进程和工作目录后解除占用。'
        }
    },
  )
}
