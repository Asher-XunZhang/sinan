import { createHash } from 'node:crypto'
import { openSync, closeSync, readSync, fstatSync, constants, lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { dimensions } from './acceptance.mjs'

// An optional repository contract is data. It can only add obligations.
// Freeze it before any implementation, including before a role opens a thread.
export function projectHarness(directory, goal) {
  if (!directory) return
  const path = join(directory, 'sinan.harness.json')
  let fd
  try {
    if (realpathSync(directory) !== directory) throw Error()
    if (!lstatSync(path).isFile()) throw Error()
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > 16384 || stat.nlink !== 1) throw Error()
    const data = Buffer.alloc(stat.size)
    if (readSync(fd, data) !== data.length) throw Error()
    const doc = JSON.parse(data)
    if (
      doc.version !== 1 ||
      Object.keys(doc).some((k) => !['version', 'checks', 'capabilities', 'comparisonCases'].includes(k)) ||
      !doc.checks ||
      typeof doc.checks !== 'object' ||
      !Object.keys(doc.checks).length
    )
      throw Error()
    for (const [key, test] of Object.entries(doc.checks)) {
      if (
        !Object.hasOwn(dimensions, key) ||
        typeof test !== 'string' ||
        !test.trim() ||
        test.length > 180 ||
        /[\p{Cc}\p{Cf}]/u.test(test)
      )
        throw Error()
    }
    const c = doc.capabilities
    if (c !== undefined) {
      const tags = (v) =>
        Array.isArray(v) &&
        v.length <= 24 &&
        v.every((x) => typeof x === 'string' && /^[a-z0-9][a-z0-9._:@-]{0,63}$/i.test(x))
      if (
        !c ||
        Object.keys(c).some((k) => !['facts', 'exclude', 'roles', 'trials'].includes(k)) ||
        !tags(c.facts) ||
        ('exclude' in c && !tags(c.exclude)) ||
        ('trials' in c && typeof c.trials !== 'boolean') ||
        ('roles' in c &&
          (!c.roles ||
            typeof c.roles !== 'object' ||
            Array.isArray(c.roles) ||
            Object.entries(c.roles).some(
              ([k, v]) =>
                !k || typeof v !== 'string' || !v.trim() || v.length > 300 || /[\p{Cc}\p{Cf}]/u.test(v),
            )))
      )
        throw Error()
    }
    // Retain just the selected case, never other tasks' wording. The digest
    // pins the declarations along with all mandatory checks.
    let comparisonCase
    if (doc.comparisonCases !== undefined) {
      if (!Array.isArray(doc.comparisonCases)) throw Error()
      const ids = new Set(),
        goals = new Set()
      for (const row of doc.comparisonCases) {
        if (
          !row ||
          Object.keys(row).some((k) => !['id', 'goals'].includes(k)) ||
          typeof row.id !== 'string' ||
          !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(row.id) ||
          ids.has(row.id) ||
          !Array.isArray(row.goals) ||
          row.goals.length < 2
        )
          throw Error()
        ids.add(row.id)
        for (const text of row.goals) {
          if (
            typeof text !== 'string' ||
            !text ||
            text.length > 4000 ||
            text.trim() !== text ||
            text.includes('\0') ||
            goals.has(text)
          )
            throw Error()
          goals.add(text)
          if (goal === text) comparisonCase = row.id
        }
      }
    }
    return {
      digest: createHash('sha256').update(data).digest('hex'),
      checks: doc.checks,
      ...(comparisonCase && { comparisonCase }),
      ...(c && { capabilities: c }),
    }
  } catch (e) {
    if (e.code === 'ENOENT' && realDirectory(directory)) return
    return { error: '无法读取项目根目录的 sinan.harness.json，请核对文件类型、格式和检查项。' }
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}
function realDirectory(directory) {
  try {
    return realpathSync(directory) === directory
  } catch {
    return false
  }
}

// Absence is also a pinned version. An unreadable contract must never match it.
export function currentContractIssue(job, actual = projectHarness(job.directory, job.goal)) {
  if (job.harness?.error) return job.harness.error
  if (actual?.error) return actual.error
  if (actual?.digest !== job.harness?.digest || (job.harness && !job.harness.digest))
    return '项目验收约定已变化，需按新版本重新验收。'
}

export function bindChecks(criteria, contract) {
  for (const [key, text] of Object.entries(contract?.checks || {})) {
    criteria[key] = {
      required: true,
      test: ('项目必验「' + text + '」。' + criteria[key].test).slice(0, 450),
    }
  }
  return criteria
}

export function contractIssue(j, criteria) {
  if (j.harness?.error) return j.harness.error
  for (const [key, text] of Object.entries(j.harness?.checks || {})) {
    if (!criteria?.[key]?.required || !criteria[key].test?.startsWith('项目必验「' + text + '」。'))
      return '项目验收缺少必验项 · ' + dimensions[key]
  }
}
