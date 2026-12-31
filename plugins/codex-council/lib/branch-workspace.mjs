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
// Retain only the identity for final read-only checks. Never use this as
// a writable instance root or to create a resumed worker.
export function restoredReviewRoot(job) {
  if (!job.restart?.steps?.some((x) => x.phase === 'work' && x.published?.length)) return
  try {
    return { root: job.directory, id: directory(job.directory) }
  } catch {
    // A missing root fails closed if final handoff includes a file receipt.
  }
}

export function freshProject(job, home, editable = false) {
  if (job.kind !== 'work' || !job.write || job.restart) return
  // A blocked team can issue fresh instance assignments from the current
  // project. Never move a resumed provider thread or a stopped execution.
  const newAssignments =
    editable && job.assignment?.team && job.resumeOf && job.followUp === job.resumeOf && !job.requireThread
  if (job.resumeOf && !newAssignments) return
  // A setup-only predecessor has no implementation to resume. It keeps its
  // conversation edge, but a still-empty project may start its first cohort.
  if (job.followUp && !newAssignments && !(job.preparedBy && job.decisionId)) return
  try {
    const root = job.directory
    const id = directory(root)
    const rel = relative(root, realpathSync(home))
    if (!rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) return
    if (job.followUp && !newAssignments && readdirSync(root).length) return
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
// Keep only the named test text and file fingerprints in the active run.
// The reviewer can compare the original even in a project with no Git history.
export function captureReviewBase(project, names, fingerprints = false) {
  if (!project || (!names.length && !fingerprints)) return
  try {
    checkRoot(project)
    const before = snapshot(project.root)
    const tests = []
    let remaining = 12000
    for (const name of names) {
      const row = before.get(join(name))
      if (!row || row.data.length > remaining || row.data.includes(0)) continue
      tests.push({ path: name, sha256: row.digest, text: row.data.toString('utf8') })
      remaining -= row.data.length
    }
    if (!tests.length && !fingerprints) return
    const manifest = new Map([...before].map(([name, f]) => [name, { digest: f.digest, mode: f.mode }]))
    return () => {
      let changed, hashes
      try {
        checkRoot(project)
        const current = snapshot(project.root)
        changed = [...new Set([...current.keys(), ...manifest.keys()])].filter(
          (name) => !same(manifest.get(name), current.get(name)),
        )
        if (fingerprints)
          hashes = changed
            .slice(0, 32)
            .map((name) => [
              name.split(sep).join('/'),
              manifest.get(name)?.digest ?? null,
              current.get(name)?.digest ?? null,
            ])
      } catch {
        // Unavailable comparison is distinct from an unchanged directory.
      }
      return {
        tests,
        ...(hashes && { hashes, beforeCount: manifest.size }),
        changed: changed?.slice(0, 32).map((path) => path.split(sep).join('/')),
        count: changed?.length,
      }
    }
  } catch {
    // Oversized or unsafe directories keep the ordinary review path.
  }
}

function same(a, b) {
  return a && b && a.digest === b.digest && a.mode === b.mode
}
function checkRoot(project) {
  if (directory(project.root) !== project.id) throw Error('原项目目录已变化，未合入并行交付。')
}
// A later writer (including an external editor) can still invalidate a
// successful branch review before handoff. Only a subsequent successful
// review of the same path replaces its receipt.
export function reviewIssue(project, steps) {
  const signed = new Map()
  for (const x of steps) {
    if (x.phase !== 'review' || x.status !== 'done' || x.returnForCorrection) continue
    for (const f of x.reviewedFiles || []) signed.set(f.path, f)
  }
  if (!signed.size) return
  try {
    checkRoot(project)
    const current = snapshot(project.root)
    for (const [path, f] of signed) {
      const file = current.get(path)
      if (!file || file.digest !== f.digest || (f.mode != null && f.mode !== file.mode))
        return '复核版本已变化，请重新核验：' + path.slice(0, 180)
    }
  } catch {
    return '无法核实已复核的文件版本，请检查项目目录和权限。'
  }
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
  function publish(restrictTo) {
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
    if (restrictTo && added.some(([path]) => !restrictTo.some((f) => f.path === path)))
      throw Error('验收整改超出原分支已合入的文件范围。')
    // Move a changed baseline aside on its own filesystem. Check its identity
    // and bytes again before publishing with exclusive creation. Restore only
    // to an unoccupied name if a later path fails.
    const backups = [],
      created = [],
      published = [],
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
          // Windows may report a different mode from the POSIX creation mask.
          // Sign the actual published file while we still own its handle.
          published.push({
            path,
            before: original?.digest ?? null,
            digest: file.digest,
            mode: fstatSync(fd).mode & 0o777,
          })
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
      return published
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
  // A branch review only signs the exact paths published by its subject.
  // Never certify stale evidence, even if another publisher won during review.
  function verify(files) {
    checkRoot(project)
    if (directory(cwd) !== key) throw Error('复核目录已变化')
    const current = snapshot(project.root),
      inspected = snapshot(cwd)
    for (const { path, digest, mode } of files) {
      const before = base.get(path)
      if (
        !before ||
        before.digest !== digest ||
        (mode != null && mode !== before.mode) ||
        !same(before, current.get(path)) ||
        !same(before, inspected.get(path))
      )
        throw Error('复核版本已变化，请重新核验：' + path.slice(0, 180))
    }
  }
  function verifyInputs() {
    checkRoot(project)
    if (directory(cwd) !== key) throw Error('构建目录已变化。')
    const current = snapshot(project.root)
    if (current.size !== base.size) throw Error('构建期间项目已变化。')
    for (const [name, file] of base) {
      const path = join(cwd, name),
        stat = lstatSync(path)
      if (
        !same(file, current.get(name)) ||
        realpathSync(path) !== path ||
        !stat.isFile() ||
        stat.size !== file.data.length ||
        (stat.mode & 0o777) !== file.mode
      )
        throw Error('构建输入发生变化。')
      const fd = openSync(
        path,
        constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
      )
      try {
        const buffer = Buffer.alloc(file.data.length)
        if (readSync(fd, buffer, 0, buffer.length, 0) !== buffer.length || !buffer.equals(file.data))
          throw Error('构建输入发生变化。')
      } finally {
        closeSync(fd)
      }
    }
  }
  return { cwd, publish, dispose, verify, verifyInputs }
}

// Bind read-only custody to actual contents (including late additions), never
// to a timestamp or a model-supplied version string.
export function deliveryVersion(root) {
  try {
    const files = [...snapshot(root)].map(([path, f]) => [path, f.digest, f.mode])
    files.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return createHash('sha256')
      .update(JSON.stringify([directory(root), files]))
      .digest('hex')
  } catch {
    return undefined
  }
}

// Collect only the paths changed under the project's exclusive write lock.
// Never persist file contents, Git metadata or a partial file inventory.
export function captureChanges(root) {
  try {
    const id = directory(root)
    const before = new Map([...snapshot(root)].map(([path, { digest, mode }]) => [path, { digest, mode }]))
    return () => {
      try {
        if (directory(root) !== id) return null
        const after = snapshot(root)
        const files = []
        for (const path of new Set([...before.keys(), ...after.keys()])) {
          const f = after.get(path)
          if (!same(before.get(path), f))
            files.push(f ? { path, digest: f.digest, mode: f.mode } : { path, removed: true })
        }
        return { id, files }
      } catch {
        return null
      }
    }
  } catch {
    return () => null
  }
}

export function checkChanges(root) {
  let current, id
  return (record) => {
    if (!record) return false
    try {
      id ??= directory(root)
      if (record.id && record.id !== id) return false
      current ??= snapshot(root)
      return record.files.every((f) => {
        const file = current.get(f.path)
        return f.removed ? !file : file?.digest === f.digest && (f.mode == null || f.mode === file?.mode)
      })
    } catch {
      return false
    }
  }
}
