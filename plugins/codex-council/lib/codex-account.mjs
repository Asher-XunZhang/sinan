import { withServer } from './codex-history.mjs'
import { check } from './domain.mjs'

// Only the initiating view receives the OAuth URL. No credentials enter the board.
export function codexAccount(open = withServer) {
  let live, outcome
  async function handle({ op }) {
    if (op === 'logout') {
      check(!live, '请先取消正在进行的登录。')
      await open((rpc) => rpc('account/logout', {}))
      outcome = undefined
      return handle({ op: 'read' })
    }
    if (op === 'read') {
      if (live) return { pending: true }
      const { account } = await open((rpc) => rpc('account/read', { refreshToken: false }))
      return {
        provider: account?.type,
        email: account?.email?.replace(/^(.).*@/, '$1***@'),
        plan: account?.planType,
        outcome,
      }
    }
    if (op === 'cancel') {
      check(live, '没有进行中的登录。')
      live.finish('canceled')
      await live.done
      return handle({ op: 'read' })
    }
    check(op === 'login' && !live, '已有登录正在进行。')
    const start = Promise.withResolvers(),
      end = Promise.withResolvers()
    const session = (live = { finish: end.resolve })
    let loginId
    session.done = open(
      async (rpc) => {
        const login = await rpc('account/login/start', { type: 'chatgpt' })
        const url = new URL(login.authUrl)
        check(
          login.type === 'chatgpt' &&
            login.loginId &&
            url.protocol === 'https:' &&
            ['auth.openai.com', 'chatgpt.com', 'auth0.openai.com'].includes(url.hostname),
          '登录地址无效。',
        )
        loginId = login.loginId
        start.resolve({ url: url.href, pending: true })
        outcome = await end.promise
        if (outcome === 'canceled') await rpc('account/login/cancel', { loginId })
      },
      undefined,
      {
        timeout: 300000,
        onClose: () => end.resolve('failed'),
        notify(method, p) {
          if (method === 'account/login/completed' && loginId && p?.loginId === loginId)
            end.resolve(p.success ? 'success' : 'failed')
        },
      },
    )
      .catch(() => {
        outcome = 'failed'
        start.reject(Error('无法启动 Codex 登录，请检查本机 Codex 版本和登录方式。'))
      })
      .finally(() => {
        live = null
      })
    return start.promise
  }
  return {
    handle,
    async stop() {
      if (live) {
        live.finish('canceled')
        await live.done
      }
    },
  }
}
