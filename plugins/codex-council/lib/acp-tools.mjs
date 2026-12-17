import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'

// One short-lived MCP endpoint per ACP turn. The client can only see the
// read-only capabilities the scheduler already granted to this specific role.
export async function readTools(spec, signal) {
  const adapters = [spec.access, spec.decisions].filter(Boolean)
  if (!adapters.length) return
  const token = randomBytes(32).toString('hex')
  const controller = new AbortController()
  const bound = AbortSignal.any([signal, controller.signal])
  const server = createServer(async (req, res) => {
    const end = (status) => {
      res.writeHead(status)
      res.end()
    }
    if (
      req.headers.origin ||
      req.url !== '/mcp' ||
      req.headers.host !== host ||
      req.headers.authorization !== 'Bearer ' + token ||
      bound.aborted
    )
      return end(403)
    if (req.method !== 'POST') return end(405)
    try {
      let raw = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 16384) return end(413)
      }
      const { id, method, params, jsonrpc } = JSON.parse(raw)
      if (jsonrpc !== '2.0') return end(400)
      if (id === undefined) return end(202)
      let result, error
      if (method === 'initialize')
        result = {
          protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26'].includes(params?.protocolVersion)
            ? params.protocolVersion
            : '2025-11-25',
          capabilities: { tools: {} },
          serverInfo: { name: 'sinan', version: '1' },
        }
      else if (method === 'ping') result = {}
      else if (method === 'tools/list')
        result = {
          tools: adapters.map(({ tool: { name, description, inputSchema } }) => ({
            name,
            description,
            inputSchema,
            annotations: { readOnlyHint: true, openWorldHint: false },
          })),
        }
      else if (method === 'tools/call') {
        const target = adapters.find((a) => a.tool.name === params?.name)
        if (!target) return end(403)
        const output = await target.call({ tool: target.tool.name, arguments: params.arguments }, bound)
        result = {
          content: output.contentItems.map(({ text }) => ({ type: 'text', text })),
          isError: !output.success,
        }
      } else error = { code: -32601, message: 'Method not found' }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result, error }))
    } catch {
      end(400)
    }
  })
  let host
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  host = '127.0.0.1:' + server.address().port
  return {
    config: {
      type: 'http',
      name: 'sinan',
      url: 'http://' + host + '/mcp',
      headers: [{ name: 'Authorization', value: 'Bearer ' + token }],
    },
    close() {
      controller.abort()
      server.close()
      server.closeAllConnections()
    },
  }
}
