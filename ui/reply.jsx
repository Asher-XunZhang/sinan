import React, { memo } from 'react'
import { compiler } from 'markdown-to-jsx'
import './reply.css'

// A reply is untrusted text. Never mount model-supplied HTML or fetch its images.
function Link({ href, children }) {
  if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) return children
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
}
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
  overrides: { a: Link, img: ({ alt }) => alt || '图片', table: Table },
}
const streamingOptions = { ...options, optimizeForStreaming: true }

export const Reply = memo(function Reply({ children, streaming = false }) {
  if (!children) return null
  let content
  try {
    content = compiler(children, streaming ? streamingOptions : options)
  } catch {
    content = <p>{children}</p>
  }
  return <div className="reply-markdown">{content}</div>
})
