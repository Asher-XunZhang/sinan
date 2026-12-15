import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

test(
  'Windows installer leaves unrelated ports and running work untouched',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), '司南 安装检查-'))
    const stub = join(dir, 'cli.mjs')
    writeFileSync(stub, 'console.log("[]")')
    let unrelated = true
    const server = createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify(
          unrelated
            ? {}
            : req.url === '/api/status'
              ? {
                  service: 'codex-council',
                  pid: process.pid,
                  url: 'http://127.0.0.1:' + server.address().port,
                  version: '0.5.0',
                }
              : { jobs: [{ status: 'running' }] },
        ),
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.close()
      rmSync(dir, { recursive: true, force: true })
    })
    for (const message of [/端口占用/, /还有任务/]) {
      const result = await new Promise((done) => {
        const child = execFile(
          process.env.ComSpec,
          ['/d', '/v:off', '/s', '/c', '""' + resolve('Install-Sinan.cmd') + '""'],
          {
            windowsHide: true,
            windowsVerbatimArguments: true,
            timeout: 20000,
            env: {
              ...process.env,
              COUNCIL_HOME: dir,
              CODEX_HOME: dir,
              LOCALAPPDATA: dir,
              COUNCIL_PORT: String(server.address().port),
              COUNCIL_CODEX: stub,
              SINAN_NO_OPEN: '1',
            },
          },
          (error, stdout, stderr) => done({ error, log: stdout + stderr }),
        )
        child.stdin.end('x')
      })
      assert.ok(result.error)
      assert.match(result.log, message)
      assert.equal(existsSync(join(dir, 'Sinan')), false)
      unrelated = false
    }
  },
)
