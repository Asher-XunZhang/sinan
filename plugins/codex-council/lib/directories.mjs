import { readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse } from 'node:path'

async function isFolder(path) {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

// A single level at a time. No file contents or recursive scans.
export async function directories({ path, hidden = false } = {}) {
  const home = homedir()
  const shortcuts = [{ name: '个人目录', path: home }]
  for (const [key, name] of [
    ['Projects', 'Projects'],
    ['Downloads', '下载'],
    ['Documents', '文稿'],
    ['Desktop', '桌面'],
  ]) {
    const candidate = join(home, key)
    if (await isFolder(candidate)) shortcuts.push({ name, path: candidate })
  }
  const start = shortcuts.find((x) => x.name === 'Projects')?.path || home
  const target = path || start
  if (typeof target !== 'string' || !isAbsolute(target) || target.includes('\0') || target.length > 4096)
    throw Error('请使用本机的绝对路径。')
  let current, entries
  try {
    current = await realpath(target)
    entries = await readdir(current, { withFileTypes: true })
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) throw Error('无法访问该目录，请选择有读取权限的目录。')
    throw Error('目录不存在或无法打开，请重新选择。')
  }
  const names = []
  for (const entry of entries) {
    if (!hidden && entry.name.startsWith('.')) continue
    if (entry.isDirectory() || (entry.isSymbolicLink() && (await isFolder(join(current, entry.name)))))
      names.push(entry.name)
  }
  names.sort(new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }).compare)
  const root = parse(current).root
  const crumbs = []
  for (let dir = current; dir !== root; dir = dirname(dir))
    crumbs.unshift({ path: dir, name: basename(dir) })
  crumbs.unshift({ path: root, name: '本机' })
  return {
    path: current,
    name: basename(current),
    parent: current === root ? null : dirname(current),
    shortcuts,
    crumbs,
    names,
  }
}
