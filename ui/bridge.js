import { App } from '@modelcontextprotocol/ext-apps/app-with-deps'
const app = new App({ name: 'sinan-console', version: '0.7.0' }, {}, { autoResize: false })
app.ontoolresult = () => {}
app.ontoolinput = () => {}
const ready = app.connect()
window.sinanOpen = async (url) => {
  await ready
  return app.openLink({ url })
}
window.sinanRequest = async (url, opts) => {
  await ready
  const endpoint = url.slice('/api/'.length)
  const body = opts.body && JSON.parse(opts.body)
  const args =
    endpoint === 'state'
      ? { seq: Number(JSON.parse(opts.headers['If-None-Match'])) }
      : endpoint === 'action'
        ? { action: body }
        : endpoint === 'import'
          ? { bundle: body }
          : body
  const res = await app.callServerTool({ name: 'council_' + endpoint, arguments: args })
  const reply = res._meta?.response
  if (!reply) throw Error(res.content?.[0]?.text || '没有收到司南的响应')
  return { status: reply.status, ok: reply.status === 200, json: async () => reply.data }
}
