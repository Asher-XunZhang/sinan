// For presentation only. Never replace evidence, goals or the user's original message.
export const titleGuide =
  '按用户使用的语言提炼主题。用一个动作概括一个具体目标，保留最关键的专名，避免罗列步骤。中文通常 8 至 12 字，含英文不超过 18 个字符，中英文间空一格。省略路径、分支全名、寒暄、确认语和执行状态。不要写标题前缀、引号、句末标点或未经证实的结果。'

export function cleanTitle(value) {
  if (typeof value !== 'string') return ''
  const title = value
    .trim()
    .replace(/^标题[：:]\s*/, '')
    .replace(/^[“「"]|[”」"。！？?!，,]+$/gu, '')
    .trim()
  if (
    !title ||
    Array.from(title).length > 24 ||
    /[\p{Cc}\p{Cf}<>`]|https?:|用户已明确确认|^# |\.\.\.|…/iu.test(title)
  )
    return ''
  return title.replace(/\s+/g, ' ')
}

export function titleSource(record) {
  let text = record.goal || record.text || ''
  let notes = record.annotations
  // Earlier jobs include the transport envelope for quoted passages.
  if (text.startsWith('# Response annotations:')) {
    const parts = text.match(
      /<response-annotations>\n(.*)\n<\/response-annotations>\s*# My request:\s*([\s\S]*)/,
    )
    if (parts) {
      text = parts[2]
      try {
        notes = JSON.parse(parts[1])
      } catch {
        /* leave the request intact */
      }
    }
  }
  const comments = Array.isArray(notes) ? notes.map((n) => n?.annotation || n?.text).filter(Boolean) : []
  return (
    [text.replace(/\n用户已明确确认以上请求。/g, ' '), ...comments].join(' ').replace(/\s+/g, ' ').trim() ||
    record.files?.[0]?.name ||
    '选文批注'
  )
}

export function displayTitle(record, source = titleSource(record)) {
  const title = cleanTitle(record.shortTitle)
  if (title) return title
  if (Array.from(source).length <= 16) return source
  const compact =
    source
      .replace(/^(?:(?:麻烦|请|帮我|我希望|我需要你|你能否|能否|先)\s*)+/, '')
      .replace(/(?:https?:\/\/|[\w.-]+\/)[\w./?=&%-]{12,}/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim() || source
  const chars = Array.from(compact)
  return chars.length <= 18 ? compact : chars.slice(0, 17).join('').trimEnd() + '…'
}

export function needsTitle(record, source = titleSource(record)) {
  return !cleanTitle(record.shortTitle) && record.status !== 'thinking' && Array.from(source).length > 16
}
