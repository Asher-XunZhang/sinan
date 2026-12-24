import { createHash } from 'node:crypto'
import { openSync, closeSync, readSync, fstatSync, constants, lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

// Match explicit test names only. Do not accept an absolute path, a hidden
// parent, a traversal or arbitrary subdirectories as a review source.
export function testNames(goal) {
  return [
    ...new Set(
      goal?.match(
        /(?<![\w./\\:-])(?:tests?\/)?(?:test_[\w-]+\.py|[\w-]+\.test\.(?:m?js|tsx?))(?![\w./\\:-])/gi,
      ),
    ),
  ].slice(0, 12)
}

// Only snapshot explicitly named, bounded documents and tests.
// Do not traverse arbitrary paths or follow links embedded in a task.
export function acceptanceSource(directory, goal) {
  const baseline = {}
  let contract = ''
  if (!directory || !goal) return { baseline, contract }
  const names = new Set([
    ...(goal.match(/(?<![\w./\\:-])README\.md(?![\w./\\:-])/gi) || []),
    ...testNames(goal),
  ])
  for (const name of [...names].slice(0, 12)) {
    let fd
    try {
      const file = join(directory, name)
      const expected = lstatSync(file)
      if (!expected.isFile() || expected.nlink !== 1 || realpathSync(file) !== file) continue
      fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
      const stat = fstatSync(fd)
      if (
        !stat.isFile() ||
        stat.dev !== expected.dev ||
        stat.ino !== expected.ino ||
        stat.nlink !== 1 ||
        stat.size > 256 * 1024 ||
        realpathSync(file) !== file
      )
        continue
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
