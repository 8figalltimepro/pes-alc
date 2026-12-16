/**
 * Tolerant XML tokenizer and tree builder for the WordprocessingML parts this
 * PES-ALC writes and reads. It is not a general XML processor: it keeps element
 * names verbatim (namespace prefixes included), collects attributes, and
 * concatenates text, which is all the DOCX build and gate need.
 */

/** Escape text for an XML text node or attribute. */
export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Parse the attributes of one tag body. */
function parseAttributes(body) {
  const attrs = {}
  const pattern = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match
  while ((match = pattern.exec(body)) !== null) {
    attrs[match[1]] = decodeEntities(match[2] ?? match[3] ?? '')
  }
  return attrs
}

/** Decode the five predefined entities plus numeric character references. */
export function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_all, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_all, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Find the index just past the tag that starts at `from`, honoring quoted `>`. */
function tagEnd(xml, from) {
  let quote = ''
  for (let index = from; index < xml.length; index += 1) {
    const character = xml[index]
    if (quote !== '') {
      if (character === quote) quote = ''
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      continue
    }
    if (character === '>') return index
  }
  return xml.length
}

/**
 * Parse an XML string into a lightweight tree.
 * @param xml - the document text.
 * @returns the synthetic `#document` root node.
 */
export function parseXml(xml) {
  const text = String(xml ?? '')
  const root = { name: '#document', attrs: {}, children: [], text: '' }
  const stack = [root]
  let cursor = 0
  const pushText = (chunk) => {
    if (chunk === '') return
    stack[stack.length - 1].text += decodeEntities(chunk)
  }
  while (cursor < text.length) {
    const open = text.indexOf('<', cursor)
    if (open === -1) {
      pushText(text.slice(cursor))
      break
    }
    if (open > cursor) pushText(text.slice(cursor, open))
    if (text.startsWith('<?', open)) {
      const close = text.indexOf('?>', open)
      cursor = close === -1 ? text.length : close + 2
      continue
    }
    if (text.startsWith('<!--', open)) {
      const close = text.indexOf('-->', open)
      cursor = close === -1 ? text.length : close + 3
      continue
    }
    if (text.startsWith('<![CDATA[', open)) {
      const close = text.indexOf(']]>', open)
      pushText(text.slice(open + 9, close === -1 ? text.length : close))
      cursor = close === -1 ? text.length : close + 3
      continue
    }
    if (text.startsWith('<!', open)) {
      const close = text.indexOf('>', open)
      cursor = close === -1 ? text.length : close + 1
      continue
    }
    const close = tagEnd(text, open + 1)
    const body = text.slice(open + 1, close)
    cursor = close + 1
    if (body.startsWith('/')) {
      const name = body.slice(1).trim()
      for (let depth = stack.length - 1; depth > 0; depth -= 1) {
        if (stack[depth].name === name) {
          stack.length = depth
          break
        }
      }
      continue
    }
    const selfClosing = body.endsWith('/')
    const content = selfClosing ? body.slice(0, -1) : body
    const space = content.search(/\s/)
    const name = (space === -1 ? content : content.slice(0, space)).trim()
    if (name === '') continue
    const node = { name, attrs: parseAttributes(space === -1 ? '' : content.slice(space)), children: [], text: '' }
    stack[stack.length - 1].children.push(node)
    if (!selfClosing) stack.push(node)
  }
  return root
}

/** Depth-first search for the first element named `name`. */
export function findFirst(node, name) {
  if (node.name === name) return node
  for (const child of node.children) {
    const found = findFirst(child, name)
    if (found !== null) return found
  }
  return null
}

/** Every element named `name`, in document order. */
export function findAll(node, name, into = []) {
  if (node.name === name) into.push(node)
  for (const child of node.children) findAll(child, name, into)
  return into
}

/** Concatenated text of a subtree. */
export function textContent(node) {
  if (node === null || node === undefined) return ''
  let text = node.text ?? ''
  for (const child of node.children) text += textContent(child)
  return text
}

/** Attribute lookup with a fallback. */
export function attr(node, name, fallback = undefined) {
  return node?.attrs?.[name] ?? fallback
}
