// Decode only the visible top-level string. A split escape, surrogate pair or
// unfinished property name must never expose JSON, evidence, or routing fields.
export function partialField(raw, field) {
  let depth = 0,
    key
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') depth--
    else if (c === ',' && depth === 1) key = undefined
    else if (c === '"') {
      const start = i++
      for (; i < raw.length && raw[i] !== '"'; i++) if (raw[i] === '\\') i++
      if (depth !== 1) continue
      if (key === field) {
        const fragment = raw.slice(start, Math.min(i, raw.length))
        for (let n = 0; n <= 5 && n < fragment.length; n++) {
          try {
            return JSON.parse(fragment.slice(0, fragment.length - n) + '"').replace(/[\uD800-\uDBFF]$/, '')
          } catch {}
        }
        return ''
      }
      if (i >= raw.length) return ''
      if (!key && /^\s*:/.test(raw.slice(i + 1))) key = raw.slice(start + 1, i)
    }
  }
  return ''
}

const instances = new WeakMap()
export function streamsFor(store) {
  if (!instances.has(store)) instances.set(store, replyStreams())
  return instances.get(store)
}
function replyStreams() {
  const buffers = new Map(),
    listeners = new Set()
  let serial = 0
  function emit(org, frame) {
    for (const sub of listeners) if (sub.org === org) sub.send(frame)
  }
  function start(a, id, field) {
    let raw = '',
      itemId,
      timer,
      latest = '',
      last = ''
    const info = {
      id: id || 'stage-' + ++serial,
      org: a.org,
      job: a.job,
      actor: a.actor,
      role: a.role,
      phase: a.phase,
    }
    const publish = () => {
      clearTimeout(timer)
      timer = null
      if (!latest || last === latest) return
      last = latest
      const frame = { ...info, text: latest }
      buffers.set(info.id, frame)
      emit(info.org, frame)
    }
    let ended = false
    return {
      delta(chunk, item) {
        if (ended || !chunk || typeof chunk !== 'string') return
        if (item !== itemId) {
          raw = ''
          itemId = item
        }
        if (raw.length > 100000) return
        raw += chunk
        if (a.type === 'roleMessage' && partialField(raw, 'route') !== 'answer') return
        const text = (
          a.type === 'teamRequest'
            ? [partialField(raw, 'reply'), partialField(raw, 'order')].filter(Boolean).join('\n')
            : partialField(raw, field || 'answer')
        ).slice(0, 12000)
        if (!text || text === latest) return
        latest = text
        if (!last) publish()
        else if (!timer) timer = setTimeout(publish, 45)
      },
      end() {
        ended = true
        publish()
        buffers.delete(info.id)
        emit(info.org, { ...info, done: true })
      },
    }
  }
  function listen(org, send) {
    const sub = { org, send }
    listeners.add(sub)
    for (const frame of buffers.values()) if (frame.org === org) send(frame)
    return () => listeners.delete(sub)
  }
  return { start, listen }
}
export async function streamStep(store, job, role, phase, run, field = 'summary') {
  const stream = streamsFor(store).start(
    { org: job.org, job: job.id, actor: role.id, role: role.title, phase },
    null,
    field,
  )
  try {
    return await run(stream.delta)
  } finally {
    stream.end()
  }
}
