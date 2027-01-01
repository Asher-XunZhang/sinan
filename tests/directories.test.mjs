import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import test from 'node:test'
import { directories } from '../plugins/codex-council/lib/directories.mjs'

test('目录选择器按服务端平台列出盘符，路径和根目录可分辨', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'sinan-picker-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const folder = join(base, '研发 01')
  await mkdir(folder)
  const path = await realpath(folder)
  const root = parse(path).root
  const view = await directories({ path: folder })
  assert.equal(view.path, path)
  assert.equal(view.parent, await realpath(base))
  assert.equal(view.crumbs[0].path, root)
  assert.equal(view.crumbs.at(-1).name, '研发 01')
  const { drives } = await directories({ drivesOnly: true })
  if (process.platform === 'win32') {
    assert.equal(view.crumbs[0].name, root.slice(0, -1))
    if (/^[a-z]:/i.test(root)) assert.ok(drives.includes(root.toUpperCase()))
  } else {
    assert.equal(view.crumbs[0].name, '本机')
    assert.equal(drives, null)
  }
  const file = join(base, 'file.txt')
  await writeFile(file, '')
  await assert.rejects(directories({ path: file }), /目录不存在或无法打开/)
  await assert.rejects(directories({ path: join(base, '缺失') }), /目录不存在或无法打开/)
  await assert.rejects(directories({ path: 'relative' }), /绝对路径/)
})
