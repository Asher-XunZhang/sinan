import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Never write the key to the board, profile or a command line. Persist the
// choice so a restart cannot silently switch a job back to a different account.
const root = () => process.env.COUNCIL_HOME || join(homedir(), '.local/share/codex-council')
const modeFile = () => join(root(), 'dsh-access')
let secret,
  connecting = false
function mode() {
  return existsSync(modeFile()) ? readFileSync(modeFile(), 'utf8') : 'local'
}
export function dshHome() {
  const current = mode()
  if (current === 'local') return process.env.DSH_HOME || join(homedir(), '.dsh')
  if (current === 'key' && secret)
    return join(root(), 'dsh-profile', createHash('sha256').update(secret).digest('hex').slice(0, 32))
  throw Error('DeepSeek Harness 未连接，请在「Agent 接入」重新登录。')
}
export function dshEnv() {
  const home = dshHome()
  const env = { ...process.env }
  if (mode() === 'key') {
    for (const key in env) if (/^(?:DEEPSEEK|ANTHROPIC|DSH)_/.test(key)) delete env[key]
    env.DEEPSEEK_API_KEY = secret
    env.DEEPSEEK_BASE_URL = 'https://api.deepseek.com/anthropic'
  }
  env.DSH_HOME = home
  return env
}
export async function dshAccount({ op, key }, request = fetch) {
  if (op === 'read') return { mode: mode(), connected: mode() === 'key' && !!secret }
  if (!['login', 'logout', 'local'].includes(op) || connecting)
    throw Error('请检查操作或等待当前登录完成。')
  connecting = true
  try {
    if (op === 'login') {
      if (typeof key !== 'string' || !/^[\x21-\x7e]{8,512}$/.test(key)) throw Error('请检查 API Key。')
      const response = await request('https://api.deepseek.com/models', {
        headers: { Authorization: 'Bearer ' + key },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      }).catch(() => null)
      if (!response?.ok || !Array.isArray((await response.json().catch(() => null))?.data))
        throw Error(
          response?.status === 401
            ? 'API Key 无效，原连接已保留。'
            : '无法验证 DeepSeek 账号，请检查网络和密钥。原连接已保留。',
        )
    }
    mkdirSync(root(), { recursive: true, mode: 0o700 })
    writeFileSync(modeFile(), { login: 'key', logout: 'off', local: 'local' }[op], { mode: 0o600 })
    secret = op === 'login' ? key : undefined
    return dshAccount({ op: 'read' })
  } finally {
    connecting = false
  }
}
