// Simulate the old status/state contract without ever touching the installed plugin.
import { switchService } from './service.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { join } from 'node:path'
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sinan-desktop-handover-')))
process.env.COUNCIL_HOME = process.env.HOME = dir
mkdirSync(join(dir, 'codex-council'))
const file = join(dir, 'codex-council', 'council.mjs')
writeFileSync(
  file,
  `
import {openSync,existsSync} from 'node:fs'
import {createServer} from 'node:http'
openSync('council.sqlite','a')
const server=createServer((req,res)=>{
 res.end(JSON.stringify(req.url==='/api/status'?{service:'codex-council',pid:process.pid,version:'0.8.1',agents:process.argv[3]?[{auth:'chatgpt'}]:undefined}:{orgs:[],jobs:existsSync('busy')?[{status:'running'}]:[]}))
})
server.listen(Number(process.argv[3]||0),'127.0.0.1',()=>console.log(server.address().port))`,
)
const servers = []
async function launch(port) {
  const child = spawn(process.execPath, [file, 'serve', ...(port ? [String(port)] : [])], { cwd: dir })
  servers.push(child)
  const [buf] = await once(child.stdout, 'data')
  return Number(buf.toString().trim())
}
try {
  const port = await launch()
  writeFileSync(join(dir, 'busy'), '')
  const start = () => launch(port)
  const mac = process.platform === 'darwin'
  await assert.rejects(switchService(port, start), mac ? /等待任务/ : /原安装方式/)
  assert.equal(servers.length, 1)
  rmSync(join(dir, 'busy'))
  if (mac) {
    await switchService(port, start)
    assert.equal(servers.length, 2)
    console.log('Only the idle verified test service switched')
  } else {
    await assert.rejects(switchService(port, start), /原安装方式/)
    assert.equal(servers.length, 1)
    assert.equal(servers[0].exitCode, null)
    console.log('The macOS-only handover preserved the original service while busy and idle')
  }
} finally {
  for (const child of servers)
    if (child.exitCode === null && child.signalCode === null) {
      child.kill()
      await once(child, 'close')
    }
  rmSync(dir, { recursive: true, force: true })
}
