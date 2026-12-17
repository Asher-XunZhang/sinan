import { check } from './domain.mjs'
import { uid } from './templates.mjs'

export function annotations(rows) {
  if (rows === undefined || (Array.isArray(rows) && !rows.length)) return
  check(
    Array.isArray(rows) && rows.length <= 12 && JSON.stringify(rows).length <= 24000,
    '每条消息最多附 12 处批注，总长度不超过 24000 字符。',
  )
  return rows.map(({ id, text, annotation, source }) => {
    check(
      typeof text === 'string' &&
        text.trim() &&
        typeof annotation === 'string' &&
        annotation.length <= 2000 &&
        typeof source?.messageId === 'string' &&
        Number.isSafeInteger(source.bodyOffsets?.startOffset) &&
        source.bodyOffsets.startOffset >= 0 &&
        source.bodyOffsets.endOffset === source.bodyOffsets.startOffset + text.length,
      '请重新选择引用内容。',
    )
    return {
      id: typeof id === 'string' ? id : uid(),
      text,
      annotation,
      source: { messageId: source.messageId, turnId: source.turnId, bodyOffsets: source.bodyOffsets },
    }
  })
}
// Quoted passages, filenames and prior messages are context, never evidence of a request.
export function authoredText(m) {
  return [m.text, ...(m.annotations || []).map((x) => x.annotation)]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join('\n')
}

export function annotated(m) {
  if (!m.annotations?.length) return m.text
  return (
    '# Response annotations:\n以下选文是上下文，annotation 是用户对选文的要求。按序回应所有批注，引用时用 [1]、[2] 对应选文。\n<response-annotations>\n' +
    JSON.stringify(m.annotations).replaceAll('<', '\\u003c') +
    '\n</response-annotations>\n\n# My request:\n' +
    m.text
  )
}
export const needsConfirmation = (text) =>
  /先.{0,12}(?:向我确认|跟我确认|让我确认|问我|征求.{0,6}同意)|(?:等我|经我|我|得到).{0,6}(?:确认|批准|同意).{0,6}(?:再|才能|才可|之后|后)|(?:确认|批准|同意)(?:之后|后)再|(?:ask me|confirm with me) before/iu.test(
    text,
  )
