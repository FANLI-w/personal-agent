import { DomUtils, parseDocument } from 'htmlparser2'

type Element = ReturnType<typeof DomUtils.getElementsByTagName>[number]
type Change = { text: string; terms: string[] }
type Paint = 'color' | 'background-color'
const paintProperties: Paint[] = ['color', 'background-color']

const hidden = new Set(['script', 'style', 'template', 'noscript', 'textarea', 'xmp', 'iframe', 'object', 'svg', 'math'])
const heading = /^h[1-6]$/
const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim()

function shortText(text: string, limit = 36) {
  const value = normalize(text)
  return value.length <= limit && !/[「」<>。！？!?\p{Cc}\p{Cf}]/u.test(value) ? value : ''
}

function elements(html: string) {
  const document = parseDocument(html)
  const nodes = new Map<string, Element>()
  const styles: string[] = []
  const groups = new Map<string, number>()
  let conditionalStyles = false
  const pending: { node: Pick<Element, 'children'>; path: string }[] = [{ node: document, path: '' }]
  while (pending.length) {
    const { node, path } = pending.pop()!
    const counts = new Map<string, number>()
    for (const child of node.children) {
      if (child.type === 'style') {
        styles.push(ownText(child))
        if (child.attribs.media) conditionalStyles = true
      }
      if (child.type !== 'tag') continue
      if (hidden.has(child.name)) continue
      if (child.name === 'link' && /\bstylesheet\b/iu.test(child.attribs.rel ?? '')) conditionalStyles = true
      const count = (counts.get(child.name) ?? 0) + 1
      counts.set(child.name, count)
      const group = path + '/' + child.name
      groups.set(group, count)
      const key = group + '#' + count
      nodes.set(key, child)
      // A very deep or malformed document can still be delivered without a detailed description.
      if (key.length < 512) pending.push({ node: child, path: key })
    }
  }
  return { nodes, groups, styles: styles.join('\n'), conditionalStyles }
}

function ownText(node: Element) {
  return normalize(node.children.filter(child => child.type === 'text').map(child => child.data).join(''))
}

function headingText(node: Element) {
  const pending = [...node.children].reverse()
  let text = ''
  while (pending.length && text.length < 48) {
    const child = pending.pop()!
    if (child.type === 'text') text += child.data
    else if (child.type === 'tag' && !hidden.has(child.name)) {
      for (let i = child.children.length - 1; i >= 0; i--) pending.push(child.children[i]!)
    }
  }
  return shortText(text)
}

function declarations(css = '') {
  const values = new Map<string, string | null>()
  if (css.length > 2048) return values.set('all', null)
  for (const declaration of css.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
    const [, property, value] = /^([a-z-]+)\s*:\s*([^{};]+)$/iu.exec(declaration.trim()) ?? []
    if (!property || !value) continue
    const key = property.toLowerCase()
    values.set(key, values.has(key) || value.includes('!') ? null : value.toLowerCase())
  }
  return values
}

function cssRules(css: string) {
  if (css.length > 16_384) return
  const rules = []
  // Only flat, unambiguous selector rules can support a specific description.
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '').trim()
  if (source.includes('@')) return
  let end = 0
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/gyu)) {
    if (rules.length === 128) return
    end += match[0].length
    const selectors = match[1]!.split(',').map(normalize)
    if (selectors.length > 16) return
    rules.push({ selectors, values: declarations(match[2]!) })
  }
  if (!source.slice(end).trim()) return rules
}

function matches(selector: string, node: Element) {
  if (selector === '*') return true
  const simple = /^([a-z][\w-]*)?([.#][\w-]+)?$/iu.exec(selector)
  if (!simple || (!simple[1] && !simple[2])) return
  if (simple[1] && simple[1].toLowerCase() !== node.name) return false
  const qualifier = simple[2]
  if (!qualifier) return true
  return qualifier[0] === '#' ? node.attribs.id === qualifier.slice(1)
    : (node.attribs.class ?? '').split(/\s+/u).includes(qualifier.slice(1))
}

const namedColors: Readonly<Record<string, string>> = {
  purple: '紫色', rebeccapurple: '紫色', darkviolet: '紫色', blueviolet: '紫色', indigo: '靛蓝色', violet: '紫色',
  red: '红色', blue: '蓝色', green: '绿色', darkgreen: '深绿色', black: '黑色', white: '白色', orange: '橙色',
  yellow: '黄色', pink: '粉色', gray: '灰色', grey: '灰色', brown: '棕色', cyan: '青色', teal: '青绿色',
  navy: '深蓝色', gold: '金黄色', lime: '亮绿色', crimson: '绯红色',
}

function colorName(value: string) {
  if (Object.hasOwn(namedColors, value)) return namedColors[value]
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/u.exec(value)?.[1]
  const rgb = hex
    ? (hex.length === 3 ? [...hex].map(part => part + part) : hex.match(/../g)!)
      .map(part => Number.parseInt(part, 16))
    : /^rgb\(\s*(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})(?:\s*,\s*|\s+)(\d{1,3})\s*\)$/u.exec(value)?.slice(1).map(Number)
  if (!rgb || rgb.some(part => part > 255)) return
  const [r, g, b] = rgb as [number, number, number]
  const max = Math.max(r, g, b), min = Math.min(r, g, b), chroma = max - min
  if (max < 33) return '黑色'
  if (min > 232) return '白色'
  if (chroma < 20) return '灰色'
  const segment = max === r ? (g - b) / chroma : max === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma
  const hue = (60 * segment + 360) % 360
  if (hue < 15 || hue >= 345) return '红色'
  if (hue < 43) return max < 150 ? '棕色' : '橙色'
  if (hue < 68) return '黄色'
  if (hue < 163) return max < 150 ? '深绿色' : '绿色'
  if (hue < 197) return '青色'
  if (hue < 254) return '蓝色'
  if (hue <= 300) return '紫色'
  return '粉色'
}

function paint(node: Element, rules: NonNullable<ReturnType<typeof cssRules>>, property: Paint) {
  const candidates: (string | null)[] = []
  const confounds = ['all', 'animation', 'animation-name', property === 'color' ? '-webkit-text-fill-color' : 'background']
  for (const { selectors, values } of [...rules, { selectors: ['*'], values: declarations(node.attribs.style) }]) {
    if (!values.has(property) && !confounds.some(name => values.has(name))) continue
    const match = selectors.map(selector => matches(selector, node))
    if (match.every(value => value === false)) continue
    if (match.includes(undefined) || confounds.some(name => values.has(name))) return null
    candidates.push(values.get(property) ?? null)
  }
  // Unresolved specificity, duplicate declarations and !important all warrant a neutral summary.
  return candidates.length > 1 ? null : candidates[0]
}

function styleChanges(previous: Element, node: Element, old: NonNullable<ReturnType<typeof cssRules>>,
  next: NonNullable<ReturnType<typeof cssRules>>, changes: Change[]) {
  for (const property of paintProperties) {
    if (property === 'color' ? !heading.test(node.name) : node.name !== 'body') continue
    const before = paint(previous, old, property), after = paint(node, next, property)
    if (before === null || !after || before === after) continue
    const value = colorName(after)
    if (!value || (before && colorName(before) === value)) continue
    if (property === 'background-color') {
      changes.push({ text: `页面背景色已设为${value}`, terms: ['背景', value, after] })
      continue
    }
    const title = headingText(node)
    const target = title ? title + '的标题' : '页面标题'
    changes.push({ text: `${target}已经改成${value}了`, terms: [title, '标题', '颜色', value, after] })
  }
}

export function summarizeHtmlDelivery(original: string, revised: string, executionNote: string) {
  const before = elements(original), after = elements(revised)
  const changes: Change[] = []
  const stylesheetChanged = before.styles !== after.styles || before.conditionalStyles !== after.conditionalStyles
  const oldCss = before.conditionalStyles ? undefined : cssRules(before.styles)
  const newCss = after.conditionalStyles ? undefined : cssRules(after.styles)
  let subjects = 0
  let textChanged = false, styleChanged = stylesheetChanged, linksChanged = false, imagesChanged = false
  let structureChanged = before.nodes.size !== after.nodes.size
  const unmatched = new Set<string>()
  for (const [key, node] of after.nodes) {
    const previous = before.nodes.get(key)
    const group = key.slice(0, key.lastIndexOf('#'))
    const parent = key.slice(0, key.lastIndexOf('/'))
    if (unmatched.has(parent) || !previous || previous.attribs.id !== node.attribs.id ||
        before.groups.get(group) !== after.groups.get(group)) {
      structureChanged = true
      unmatched.add(key)
      continue
    }
    const old = ownText(previous), value = ownText(node)
    if (old !== value) {
      const text = shortText(value)
      const label = node.name === 'title' ? '网页标签页标题' : node.name === 'h1' ? '页面主标题' : heading.test(node.name) ? '副标题'
        : node.name === 'button' ? '按钮文字' : '正文'
      if (text) changes.push({ text: `${label}已改成「${text}」`, terms: [label, text, label.includes('标题') ? '标题' : '文字'] })
      else textChanged = true
    }
    const elementStyleChanged = node.attribs.style !== previous.attribs.style || node.attribs.class !== previous.attribs.class
    styleChanged ||= elementStyleChanged
    if ((stylesheetChanged || elementStyleChanged) && (heading.test(node.name) || node.name === 'body') &&
        oldCss && newCss && subjects++ < 128) styleChanges(previous, node, oldCss, newCss, changes)
    if (node.name === 'a' && node.attribs.href !== previous.attribs.href) linksChanged = true
    if (node.name === 'img' && ['src', 'srcset', 'alt'].some(attr => node.attribs[attr] !== previous.attribs[attr])) imagesChanged = true
  }
  if (textChanged) changes.push({ text: '网页文字有更新', terms: ['文字', '正文'] })
  if (linksChanged) changes.push({ text: '网页链接已更新', terms: ['链接'] })
  if (imagesChanged) changes.push({ text: '网页图片信息已更新', terms: ['图片'] })
  if (structureChanged) changes.push({ text: '网页内容结构有调整', terms: ['结构', '增', '删'] })
  if (styleChanged && !changes.some(change => change.terms.includes('颜色') || change.terms.includes('背景')))
    changes.push({ text: '网页样式有调整', terms: ['样式', '颜色', '布局'] })

  // The workbench note can prioritize byte-backed facts and report remaining work. It never supplies the facts themselves.
  const note = executionNote.length <= 320 ? executionNote : ''
  const priority = (change: Change) => change.terms.filter(term => term.length > 1 && note.includes(term)).length
  const highlights = [...new Map(changes.map(change => [change.text, change])).values()]
    .sort((one, other) => priority(other) - priority(one))
  const partial = /(?:^|\n)\s*交付状态[：:]\s*部分完成\s*(?:$|\n)/u.test(note)
  const uncertain = /(?:^|\n)\s*交付状态[：:]\s*需要核对\s*(?:$|\n)/u.test(note)
  const remainder = partial ? '还有部分改动没完成。' : uncertain ? '部分效果还需要核对。' : ''
  const visible = highlights.slice(0, 2).map(change => change.text)
  if (!visible.length) return '网页修订稿已交回，具体改动还需要核对。' + (partial ? remainder : '')
  return visible.join('，') + '。' + remainder
}
