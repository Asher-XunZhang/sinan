import React, { memo } from 'react'
import { compiler } from 'markdown-to-jsx'
import './reply.css'

import { Link, Picture } from './attachment'

function Table({ children }) {
  return (
    <div className="reply-table">
      <table>{children}</table>
    </div>
  )
}
const options = {
  wrapper: React.Fragment,
  forceBlock: true,
  disableParsingRawHTML: true,
  enforceAtxHeadings: true,
  preserveFrontmatter: true,
  overrides: { a: Link, img: Picture, table: Table },
}
const streamingOptions = { ...options, optimizeForStreaming: true }

export const Reply = memo(function Reply({ children, streaming = false, response, turn }) {
  if (!children) return null
  let content
  try {
    content = compiler(children, streaming ? streamingOptions : options)
  } catch {
    content = <p>{children}</p>
  }
  return (
    <div className="reply-markdown" data-response={response} data-turn={turn}>
      {content}
    </div>
  )
})
