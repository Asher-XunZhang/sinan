// One ordered, in-memory input for project handover and role learning. Never
// persist raw transcript text in the task or silently stop at a prompt limit.
export function transcriptParts(rows, size = 36000) {
  if (!Number.isSafeInteger(size) || size < 2) throw Error('分段长度无效。')
  if (!rows?.length || rows.skipped?.length) throw Error('未能完整读取所选对话，请核对来源后重试。')
  const parts = []
  let part = [],
    used = 0
  for (const row of rows.full || rows) {
    if (!row.text || !row.turn || !row.key) throw Error('对话缺少正文或轮次编号。')
    // Start image turns on a fresh page. Binary payloads never go into the JSON prompt.
    if (row.images?.length && part.length) used = size
    let offset = 0
    while (offset < row.text.length) {
      if (used >= size || part.length >= 96) {
        parts.push(part)
        part = []
        used = 0
      }
      let end = Math.min(offset + size - used, row.text.length)
      if (end < row.text.length && /[\uD800-\uDBFF]/.test(row.text[end - 1])) end--
      if (end === offset) {
        used = size
        continue
      }
      if (offset === 0 && row.images?.length) Object.defineProperty(part, 'images', { value: row.images })
      part.push({
        key: row.key,
        thread: row.thread,
        at: row.at,
        status: row.status,
        offset,
        more: end < row.text.length,
        text: row.text.slice(offset, end),
      })
      used += end - offset
      offset = end
    }
  }
  if (part.length) parts.push(part)
  return parts
}
