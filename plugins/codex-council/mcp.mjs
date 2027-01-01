import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
const url = 'http://127.0.0.1:' + (process.env.COUNCIL_PORT || 47831)
const uri = 'ui://sinan/council-0.12.2.html'
const mimeType = 'text/html;profile=mcp-app'
const headers = { 'x-council': '1' }
const version = '0.12.2'
const resource = { uri, name: '司南 · 组织控制台', mimeType }
const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
const tools = [
  {
    name: 'open_council',
    title: '司南 · 组织控制台',
    description: '打开司南组织架构、岗位手册、项目与 CEO 汇报。',
    inputSchema: { type: 'object', properties: {} },
    annotations: ro,
    _meta: {
      ui: { resourceUri: uri },
      'openai/ui': { entrypoints: [{ type: 'global' }, { type: 'thread' }] },
      'openai/outputTemplate': uri,
    },
  },
  {
    name: 'council_state',
    description: 'Read the local organization for the console.',
    inputSchema: { type: 'object', properties: { seq: { type: 'integer' } } },
    annotations: ro,
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_titles',
    description: 'Read or prepare short display titles for visible organization records.',
    inputSchema: {
      type: 'object',
      properties: {
        org: { type: 'string' },
        ids: { type: 'array', maxItems: 10, items: { type: 'string' } },
      },
      required: ['org', 'ids'],
    },
    annotations: { ...ro, readOnlyHint: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_briefs',
    description: 'Read or prepare display copies of existing organization records.',
    inputSchema: {
      type: 'object',
      properties: { org: { type: 'string' }, texts: { type: 'array', items: { type: 'string' } } },
      required: ['org', 'texts'],
    },
    annotations: { ...ro, readOnlyHint: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_replies',
    description: 'Read visible reply fragments for the selected organization.',
    inputSchema: {
      type: 'object',
      properties: { org: { type: 'string' } },
      required: ['org'],
      additionalProperties: false,
    },
    annotations: ro,
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_attachment',
    description: 'Preview a linked project file or save a copy to a chosen directory.',
    inputSchema: {
      type: 'object',
      properties: {
        org: { type: 'string' },
        job: { type: 'string' },
        href: { type: 'string' },
        imageOnly: { type: 'boolean' },
        directory: { type: 'string' },
      },
      required: ['org', 'href'],
      additionalProperties: false,
    },
    annotations: { ...ro, readOnlyHint: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_workspace',
    description: 'Read project files and recent command activity for the console.',
    inputSchema: {
      type: 'object',
      properties: {
        org: { type: 'string' },
        job: { type: 'string' },
        project: { type: 'string' },
        view: { type: 'string', enum: ['folder', 'file', 'activity'] },
        path: { type: 'string' },
        offset: { type: 'integer' },
        since: { type: 'integer' },
      },
      required: ['org', 'view'],
      additionalProperties: false,
    },
    annotations: ro,
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_dialogue',
    description: 'Read messages from a role in one organization task.',
    inputSchema: {
      type: 'object',
      properties: {
        org: { type: 'string' },
        job: { type: 'string' },
        actor: { type: 'string' },
        cursor: { type: 'string' },
      },
      required: ['org', 'job', 'actor'],
    },
    annotations: ro,
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_threads',
    description: 'List local Codex thread titles for the user to select.',
    inputSchema: { type: 'object', properties: { search: { type: 'string' }, cursor: { type: 'string' } } },
    annotations: ro,
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_directories',
    description: 'List folders at one level of the local project picker.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, hidden: { type: 'boolean' }, drivesOnly: { type: 'boolean' } },
    },
    annotations: ro,
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_yaml',
    description: 'Preview a YAML organization, example or package in the console without writing a file.',
    inputSchema: {
      type: 'object',
      properties: {
        org: { type: 'string' },
        template: { type: 'string', enum: ['company', 'government', 'dynasty', 'military'] },
        output: { type: 'string', enum: ['template', 'yaml'] },
      },
      required: ['org'],
    },
    annotations: ro,
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_export',
    description: 'Save a template or organization package in the selected local directory.',
    inputSchema: {
      type: 'object',
      properties: {
        org: { type: 'string' },
        template: { type: 'string', enum: ['company', 'government', 'dynasty', 'military'] },
        output: { type: 'string', enum: ['template', 'yaml', 'json'] },
        directory: { type: 'string' },
        source: { type: 'string' },
      },
      required: ['org'],
    },
    annotations: { ...ro, readOnlyHint: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_import',
    description: 'Create a new organization from a portable package.',
    inputSchema: {
      type: 'object',
      properties: { bundle: { type: 'object', additionalProperties: true } },
      required: ['bundle'],
    },
    annotations: { ...ro, readOnlyHint: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'council_action',
    description: 'Apply a user action from the organization console.',
    inputSchema: {
      type: 'object',
      properties: { action: { type: 'object', additionalProperties: true } },
      required: ['action'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } },
  },
]
function html() {
  const read = (name) => readFileSync(new URL('./' + name, import.meta.url), 'utf8')
  const inline = (name) => read('public/' + name + '.js').replace(/<\/script/gi, '<\\/script')
  const logo = 'data:image/svg+xml;base64,' + Buffer.from(read('assets/compass.svg')).toString('base64')
  return `<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${read('public/app.css')}</style></head>
  <body><div id="root"></div><script>window.sinanLogo=${JSON.stringify(logo)};${inline('bridge')}</script><script>${inline('app')}</script></body></html>`
}
async function ensure() {
  const result = await fetch(url + '/api/status', { headers, signal: AbortSignal.timeout(1500) }).catch(
    () => null,
  )
  if (result?.ok && (await result.json()).service === 'codex-council') return
  await promisify(execFile)(
    process.execPath,
    [fileURLToPath(new URL('./council.mjs', import.meta.url)), 'start'],
    { timeout: 9000, windowsHide: true },
  )
}
const message = (text) => ({ content: [{ type: 'text', text }] })
async function call({ name, arguments: args = {} }) {
  if (!tools.some((t) => t.name === name)) throw Error('No such tool')
  await ensure()
  if (name === 'open_council') return message('司南控制台已就绪。也可以通过 ' + url + ' 打开。')
  const endpoint = name.slice('council_'.length)
  const read = endpoint === 'state'
  const body =
    endpoint === 'replies'
      ? { org: args.org }
      : endpoint === 'action'
        ? args.action
        : endpoint === 'import'
          ? args.bundle
          : args
  if (endpoint === 'action' && !body?.type) throw Error('请选择操作。')
  const res = await fetch(url + '/api/' + endpoint, {
    signal: AbortSignal.timeout(['threads', 'dialogue', 'workspace'].includes(endpoint) ? 35000 : 10000),
    headers: {
      ...headers,
      'Content-Type': 'application/json',
      ...(read ? { 'If-None-Match': '"' + args.seq + '"' } : {}),
    },
    method: read ? 'GET' : 'POST',
    body: read ? undefined : JSON.stringify(body),
  })
  const data = res.status === 304 ? {} : await res.json()
  return {
    ...message(res.ok || res.status === 304 ? 'OK' : data.error),
    _meta: { response: { status: res.status, data } },
  }
}
async function handle({ method, params }) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(
          params.protocolVersion,
        )
          ? params.protocolVersion
          : '2025-11-25',
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'sinan', title: '司南', version },
      }
    case 'ping':
      return {}
    case 'tools/list':
      return { tools }
    case 'resources/list':
      return { resources: [resource] }
    case 'resources/templates/list':
      return { resourceTemplates: [] }
    case 'resources/read':
      if (params.uri !== uri) throw Error('Resource not found')
      return {
        contents: [
          {
            uri,
            mimeType,
            text: html(),
            _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } } },
          },
        ],
      }
    case 'tools/call':
      return call(params)
    default:
      throw Error('Method not found')
  }
}
for await (const line of createInterface({ input: process.stdin })) {
  let req
  try {
    req = JSON.parse(line)
    if (req.id == null) continue
    const result = await handle(req)
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }) + '\n')
  } catch (e) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: req?.id ?? null,
        error: { code: req ? -32602 : -32700, message: e.message },
      }) + '\n',
    )
  }
}
