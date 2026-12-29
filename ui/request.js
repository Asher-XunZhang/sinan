export const request = window.sinanRequest || window.fetch.bind(window)
export const headers = { 'x-council': '1' }

// Desktop transports may ignore AbortSignal. Settle the caller once even when
// the bridge returns after the timeout, without replaying a mutation.
export async function readJSON(path, options, timeout = 15000) {
  const control = new AbortController()
  let timer
  try {
    return await Promise.race([
      (async () => {
        const res = await request(path, { ...options, signal: control.signal })
        return {
          status: res.status,
          ok: res.ok,
          etag: res.headers?.get?.('ETag') ?? res.headers?.etag ?? res.headers?.ETag,
          body: res.status === 304 ? null : await res.json(),
        }
      })(),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          control.abort()
          reject(Error('连接超时'))
        }, timeout)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
