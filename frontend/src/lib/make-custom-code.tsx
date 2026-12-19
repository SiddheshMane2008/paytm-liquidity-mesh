import React from 'react'
import parse, {
  attributesToProps,
  Element,
  type HTMLReactParserOptions,
} from 'html-react-parser'

const supportedHeadElements = new Set([
  'base',
  'link',
  'meta',
  'noscript',
  'style',
  'title',
])

const allowedBodyElements = new Set(['div', 'span', 'p', 'a', 'strong', 'em', 'br'])

type HeadSlot = 'head-start' | 'head-end'

export function renderHeadCustomCode(
  html: string | undefined,
  _slot: HeadSlot,
): React.ReactNode {
  if (!html) return null

  const options: HTMLReactParserOptions = {
    replace(domNode) {
      // Never inject arbitrary <script> tags from custom code blobs (F-40 XSS hardening).
      if (domNode instanceof Element && domNode.name === 'script') {
        return <React.Fragment />
      }
      if (domNode.parent && domNode.parent.type !== 'root') return
      if (domNode instanceof Element && supportedHeadElements.has(domNode.name)) {
        return
      }
      return <React.Fragment />
    },
  }

  return parse(html, options)
}

/**
 * Strict safe renderer replacing raw `dangerouslySetInnerHTML` sink (F-40).
 * Only benign formatting tags are permitted; all scripts and inline event handlers are stripped.
 */
export function BodyCustomCode({ html }: { html: string | undefined }) {
  if (!html) return null

  const options: HTMLReactParserOptions = {
    replace(domNode) {
      if (domNode instanceof Element) {
        if (!allowedBodyElements.has(domNode.name)) {
          return <React.Fragment />
        }
        const safeProps: Record<string, unknown> = {}
        const rawProps = attributesToProps(domNode.attribs)
        for (const [key, value] of Object.entries(rawProps)) {
          if (key.toLowerCase().startsWith('on')) continue
          if (key === 'dangerouslySetInnerHTML') continue
          if (key === 'href' && typeof value === 'string') {
            if (!/^(https?:|\/|#)/i.test(value.trim())) continue
          }
          safeProps[key] = value
        }
        // Strip disallowed attributes by rebuilding the element with safe props.
        return React.createElement(
          domNode.name,
          safeProps,
          domNode.children
            .map((child) => (child.type === 'text' ? child.data : ''))
            .join(''),
        )
      }
      return undefined
    },
  }

  return <div className="custom-code-fragment">{parse(html, options)}</div>
}
