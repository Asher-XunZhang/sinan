import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  renameSync,
  linkSync,
  chmodSync,
  mkdtempSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, dirname, relative, isAbsolute, sep } from 'node:path'
import { createHash } from 'node:crypto'

// A fresh local project can start several additive work packages at once.
// Existing repositories keep their original checkout, untracked edits and
// working-directory identity. No .git or symlinks are copied or followed.
const identity = (s) => [s.dev, s.ino].join(':')
function directory(path) {
  const s = lstatSync(path)
  if (!s.isDirectory() || realpathSync(path) !== path) throw Error('并行目录已变化')
  return identity(s)
}
export function freshProject(job, home, editable = false) {
  if (job.kind !== 'work' || !job.write || job.resumeOf || job.restart || job.followUp) return
  try {
    const root = job.directory
    const id = directory(root)
    const rel = relative(root, realpathSync(home))
    if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) return
    if (editable) return { root, id, editable: true }
    if (readdirSync(root).length === 0) return { root, id }
  } catch {
    /* an inaccessible project must never enable private writes */
  }
}

function snapshot(root, output = false) {
  const files = new Map()
  let budget = 16 * 1024 * 1024,
    entries = 512
  const fail = (path) => {
    throw Error('并行目录超出范围或包含链接、特殊文件：' + path.slice(0, 180))
  }
  function visit(dir, depth) {
    if (depth > 20) fail(dir)
    directory(join(root, dir))
    for (const name of readdirSync(join(root, dir))) {
      if (!output && !dir && name === '.git') continue
      const path = join(dir, name),
        full = join(root, path)
      if (
        --entries < 0 ||
        /[\\:\x00-\x1f]/.test(name) ||
        ['.git', '.hg', '.svn'].includes(name.toLowerCase())
      )
        fail(path)
      const stat = lstatSync(full)
      if (stat.isDirectory()) {
        if (output && ['node_modules', '__pycache__', '.pytest_cache', '.venv'].includes(name)) continue
        visit(path, depth + 1)
        continue
      }
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > budget || realpathSync(full) !== full)
        fail(path)
      const fd = openSync(
        full,
        constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
      )
      try {
        const current = fstatSync(fd)
        if (!current.isFile() || identity(current) !== identity(stat) || current.size !== stat.size)
          fail(path)
        const data = Buffer.alloc(stat.size)
        let offset = 0
        while (offset < data.length) {
          const bytes = readSync(fd, data, offset, data.length - offset, offset)
          if (!bytes) fail(path)
          offset += bytes
        }
        if (fstatSync(fd).size !== data.length) fail(path)
        budget -= data.length
        const digest = createHash('sha256').update(data).digest('hex')
        files.set(path, { data, digest, identity: identity(current), mode: stat.mode & 0o777 })
      } finally {
        closeSync(fd)
      }
    }
  }
  visit('', 0)
  return files
}
function same(a, b) {
  return a && b && a.digest === b.digest && a.mode === b.mode
}
function checkRoot(project) {
  if (directory(project.root) !== project.id) throw Error('原项目目录已变化，未合入并行交付。')
}
export function forkWorkspace(project, home) {
  checkRoot(project)
  let base
  try {
    base = snapshot(project.root)
  } catch {
    return null
  }
  const cwd = mkdtempSync(join(realpathSync(home), 'branch-'))
  const key = directory(cwd)
  const dispose = () => rmSync(cwd, { recursive: true, force: true })
  try {
    for (const [name, file] of base) {
      mkdirSync(dirname(join(cwd, name)), { recursive: true, mode: 0o700 })
      writeFileSync(join(cwd, name), file.data, { flag: 'wx', mode: file.mode })
      chmodSync(join(cwd, name), file.mode)
    }
  } catch (e) {
    dispose()
    throw e
  }
  function publish() {
    checkRoot(project)
    if (directory(cwd) !== key) throw Error('独立目录已变化，未合入并行交付。')
    const branch = snapshot(cwd, true),
      current = snapshot(project.root)
    const added = []
    function conflict(path) {
      throw Error('并行交付冲突，保留原文件，需按最新版本协调：' + path.slice(0, 180))
    }
    for (const [path, original] of base) {
      const next = branch.get(path)
      if (!next || original.mode !== next.mode) conflict(path)
      if (!project.editable && (!same(original, next) || !same(original, current.get(path)))) conflict(path)
    }
    for (const [path, file] of branch) {
      const original = base.get(path),
        present = current.get(path)
      if (same(original, file) || same(present, file)) continue
      if (original && (!same(original, present) || original.identity !== present.identity)) conflict(path)
      if (!original && present) conflict(path)
      added.push([path, file, original])
    }
    // Move a changed baseline aside on its own filesystem. Check its identity
    // and bytes again before publishing with exclusive creation. Restore only
    // to an unoccupied name if a later path fails.
    const backups = [],
      created = [],
      folders = []
    try {
      for (const [path, file, original] of added) {
        let parent = project.root
        for (const part of path.split(sep).slice(0, -1)) {
          parent = join(parent, part)
          try {
            mkdirSync(parent, { mode: 0o700 })
            folders.push(parent)
          } catch (e) {
            if (e.code !== 'EEXIST') throw e
          }
          directory(parent)
        }
        const full = join(project.root, path)
        if (realpathSync(parent) !== parent) conflict(path)
        if (original) {
          const folder = mkdtempSync(join(parent, '.sinan-merge-'))
          const saved = join(folder, 'original')
          try {
            renameSync(full, saved)
          } catch (e) {
            rmdirSync(folder)
            throw e
          }
          backups.push({ folder, saved, full })
          const moved = snapshot(folder).get('original')
          if (!same(original, moved) || original.identity !== moved.identity) conflict(path)
        }
        const fd = openSync(full, 'wx', file.mode & 0o755)
        try {
          created.push([full, identity(fstatSync(fd))])
          writeFileSync(fd, file.data)
          if (original) chmodSync(full, original.mode)
        } finally {
          closeSync(fd)
        }
      }
      // Once all files are in place cleanup must never trigger rollback.
      for (const { saved, folder } of backups) {
        try {
          unlinkSync(saved)
          rmdirSync(folder)
        } catch {}
      }
      return added.map(([path, file]) => ({ path, digest: file.digest }))
    } catch (e) {
      for (const [file, id] of created.reverse()) {
        try {
          if (realpathSync(file) === file && identity(lstatSync(file)) === id) unlinkSync(file)
        } catch {}
      }
      for (const { saved, folder, full } of backups.reverse()) {
        try {
          if (realpathSync(saved) !== saved) continue
          linkSync(saved, full)
          unlinkSync(saved)
          rmdirSync(folder)
        } catch {
          /* If the target changed externally, leave its backup in place. */
        }
      }
      for (const folder of folders.reverse()) {
        try {
          if (realpathSync(folder) === folder) rmdirSync(folder)
        } catch {}
      }
      throw Error('并行交付无法合入，请核对冲突路径和权限。', { cause: e })
    }
  }
  return { cwd, publish, dispose }
}
