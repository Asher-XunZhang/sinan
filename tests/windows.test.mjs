import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse } from 'node:path'
import { codexArgsFor, codexCommand } from '../plugins/codex-council/lib/cli.mjs'
import { change, seed } from '../plugins/codex-council/lib/domain.mjs'

test(
  'Windows resolves desktop, native and npm Codex without a shell',
  { skip: process.platform !== 'win32' },
  (t) => {
    const temp = realpathSync(tmpdir())
    const bin = mkdtempSync(join(temp, '司南 & CLI-'))
    t.after(() => {
      assert.equal(dirname(realpathSync(bin)), temp)
      rmSync(bin, { recursive: true, force: true })
    })
    const script = join(bin, 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
    const shim = join(bin, 'codex.cmd')
    mkdirSync(dirname(script), { recursive: true })
    writeFileSync(shim, '@exit /b 1')
    writeFileSync(script, 'console.log(JSON.stringify(process.argv.slice(2)))')
    const env = { Path: '"' + bin + '"', CODEX_APP_RUNTIME_CLI_PATH: join(bin, 'missing.exe') }
    assert.equal(codexCommand(env), script)
    assert.equal(codexCommand({ COUNCIL_CODEX: shim }), script)
    const args = ['plugin', 'marketplace', 'add', bin]
    const [file, argv] = codexArgsFor(codexCommand(env), args)
    assert.deepEqual(JSON.parse(execFileSync(file, argv, { windowsHide: true })), args)
    const exe = join(bin, 'codex.exe')
    writeFileSync(exe, '')
    assert.equal(codexCommand(env), exe)
    env.CODEX_APP_RUNTIME_CLI_PATH = process.execPath
    assert.equal(codexCommand(env), process.execPath)
    assert.equal(codexCommand({ ...env, COUNCIL_CODEX: exe }), exe)
  },
)

test('a drive or filesystem root cannot be used as a project', () => {
  const state = seed([])
  const { id, rev } = state.orgs[0]
  assert.throws(
    () =>
      change(
        state,
        { org: id, rev, type: 'project', directory: parse(process.cwd()).root, name: 'root' },
        [],
      ),
    /需要一个具体项目目录/,
  )
})
