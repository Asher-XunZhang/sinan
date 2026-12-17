import { homedir } from 'node:os'
export function redact(value) {
  return value
    .replace(
      /((?:登录|登陆|账号|密码|凭据|login|credentials?)\s*[:：]?\s*)```[\s\S]*?(?:```|$)/gi,
      '$1[已略去]',
    )
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{10,}|ghp_\w+|Bearer\s+[\w.-]+)\b/gi, '[已略去]')
    .replace(/((?:password|api[_-]?key|token|secret|密码)\s*[:：=]\s*)\S+/gi, '$1[已略去]')
    .replaceAll(homedir(), '~')
}
