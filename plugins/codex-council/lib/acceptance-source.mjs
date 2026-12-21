import { createHash } from 'node:crypto'
import { openSync, closeSync, readSync, fstatSync, constants, lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

// Only snapshot explicitly named, bounded project-root documents and tests.
// Do not traverse arbitrary paths or follow links embedded in a task.
export function acceptanceSource(directory, goal) {
  const baseline = {}
  let contract = ''
  if (!directory || !goal) return { baseline, contract }
  const names = new Set(
    goal.match(/(?<![\w./\\-])(?:README\.md|test_[\w-]+\.py|[\w-]+\.test\.(?:m?js|tsx?))(?![\w./\\-])/gi),
  )
  for (const name of [...names].slice(0, 12)) {
    let fd
    try {
      const file = join(directory, name)
      if (realpathSync(directory) !== directory || !lstatSync(file).isFile()) continue
      fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.size > 256 * 1024) continue
      const body = Buffer.alloc(stat.size)
      if (readSync(fd, body) !== body.length) continue
      baseline[name] = createHash('sha256').update(body).digest('hex')
      if (name.toLowerCase() === 'readme.md') contract = body.toString('utf8').slice(0, 5000)
    } catch {
      /* unavailable evidence is never marked verified */
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }
  return { baseline, contract }
}
