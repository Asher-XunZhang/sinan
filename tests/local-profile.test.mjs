import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { codexProfile } from '../plugins/codex-council/lib/cli.mjs'

test('desktop Codex profile needs an explicit private opt-in, never another workspace or a login change', (t) => {
  if (process.platform === 'win32') return t.skip('POSIX permissions')
  const root = mkdtempSync(join(tmpdir(), 'sinan-agent-home-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, '.local/share/codex-council')
  const profile = join(home, 'agent-runtime')
  const marker = join(profile, '.use-shared-state')
  const base = { HOME: root, COUNCIL_HOME: home, PATH: 'unchanged' }
  const apply = (env = base) => codexProfile(env, root, 'darwin')
  assert.deepEqual(apply(), base)
  mkdirSync(profile, { recursive: true, mode: 0o700 })
  assert.deepEqual(apply(), base)
  writeFileSync(marker, '', { mode: 0o600 })
  const env = apply()
  assert.deepEqual(env, { ...base, CODEX_HOME: profile, CODEX_SQLITE_HOME: join(root, '.codex') })
  assert.equal(base.CODEX_HOME, undefined)
  assert.deepEqual(codexProfile(base, root, 'linux'), base)
  for (const extra of [
    { CODEX_HOME: 'custom' },
    { CODEX_SQLITE_HOME: 'state' },
    { COUNCIL_HOME: join(root, 'custom') },
  ]) {
    const other = { ...base, ...extra }
    assert.deepEqual(apply(other), other)
  }
  chmodSync(profile, 0o755)
  assert.throws(() => apply(), /运行目录/)
  chmodSync(profile, 0o700)
  rmSync(marker)
  symlinkSync(join(root, 'missing'), marker)
  assert.throws(() => apply(), /运行目录/)
  rmSync(profile, { recursive: true })
  const decoy = join(root, 'another')
  mkdirSync(decoy, { mode: 0o700 })
  writeFileSync(join(decoy, '.use-shared-state'), '')
  symlinkSync(decoy, profile)
  assert.throws(() => apply(), /运行目录/)
})
