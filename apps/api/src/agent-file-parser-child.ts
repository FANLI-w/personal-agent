// A disposable process: no account credentials, URL loading, rendering or OCR.
import { PDFParse } from 'pdf-parse'
import { Parser } from 'htmlparser2'
import { parseXml, XmlElement, XmlText } from '@rgrove/parse-xml'
import { createRequire } from 'node:module'
import { crc32, inflateRawSync } from 'node:zlib'

const MAX_PAGES=200, MAX_CHARS=200000, MAX_RSS=256*1024*1024
const MAX_WORD_XML = 2 * 1024 * 1024
const wordNamespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])
const ignoredTags = new Set(['head', 'title', 'script', 'style', 'template', 'noscript', 'iframe', 'object', 'svg', 'math'])
const blockTags = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'details', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul',
])
const hiddenStyle = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))\s*(?:!\s*important\s*)?(?:;|$)/i

/** Scan text nodes only. This parser has no browser, resource loader or CSS engine. */
function staticHtmlText(html: string, limit: number) {
  const parts: string[] = []
  const ignoredElements: boolean[] = []
  let ignoredDepth = 0
  let length = 0
  let separator = ''

  function addText(value: string) {
    const text = value.trim().replace(/\s+/gu, ' ')
    if (/^\s/u.test(value) && !separator) separator = ' '
    if (text) {
      const addition = (length ? separator : '') + text
      length += addition.length
      if (length > limit) throw Error('FILE_EXTRACTION_LIMIT')
      parts.push(addition)
      separator = ''
    }
    if (/\s$/u.test(value) && !separator) separator = ' '
  }

  function separate(name: string) {
    if (blockTags.has(name)) separator = '\n'
    else if ((name === 'td' || name === 'th') && !separator) separator = ' '
  }

  const parser = new Parser({
    onopentag(name, attributes) {
      if (!ignoredDepth) separate(name)
      const ignored = ignoredTags.has(name) || Object.hasOwn(attributes, 'hidden') ||
        attributes['aria-hidden']?.toLowerCase().trim() === 'true' || hiddenStyle.test(attributes.style ?? '')
      ignoredElements.push(ignored)
      if (ignored) ignoredDepth++
    },
    onclosetag(name) {
      if (!ignoredDepth) separate(name)
      if (ignoredElements.pop()) ignoredDepth--
    },
    ontext(text) {
      if (!ignoredDepth) addText(text)
    },
  })
  parser.end(html)
  return parts.join('')
}

type ZipEntry = {
  entryName: string
  isDirectory: boolean
  header: { encrypted: boolean; size: number; method: number; crc: number }
  getCompressedData(): Buffer
}

/** Open only the bounded Word document part, without following links or loading media. */
function wordBodyText(bytes: Buffer) {
  const AdmZip: new (input: Buffer) => { getEntries(): ZipEntry[] } = createRequire(import.meta.url)('adm-zip')
  const entries = new AdmZip(bytes).getEntries()
  if (entries.length > 500) throw Error('FILE_EXTRACTION_LIMIT')
  const docs = entries.filter(entry => entry.entryName === 'word/document.xml')
  const [main] = docs
  if (docs.length !== 1 || !main || main.isDirectory ||
      !entries.some(entry => entry.entryName === '[Content_Types].xml' && !entry.isDirectory)) throw Error('FILE_PARSE_FAILED')
  if (main.header.encrypted) throw Error('FILE_ENCRYPTED')
  if (main.header.size > MAX_WORD_XML) throw Error('FILE_EXTRACTION_LIMIT')
  const compressed = main.getCompressedData()
  const data = main.header.method === 0 ? compressed : main.header.method === 8
    ? inflateRawSync(compressed, { maxOutputLength: MAX_WORD_XML }) : undefined
  if (!data || data.length !== main.header.size || crc32(data) !== main.header.crc) throw Error('FILE_PARSE_FAILED')
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(data)
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('FILE_PARSE_FAILED')
  const root = parseXml(xml).root
  const name = /^(?:([^:]+):)?document$/.exec(root?.name ?? '')
  const prefix = name?.[1] ? name[1] + ':' : ''
  const namespace = name?.[1] ? 'xmlns:' + name[1] : 'xmlns'
  if (!name || !root || !wordNamespaces.has(root.attributes[namespace] ?? '')) throw Error('FILE_PARSE_FAILED')
  const body = root.children.find(node => node instanceof XmlElement && node.name === prefix + 'body')
  if (!(body instanceof XmlElement)) throw Error('FILE_PARSE_FAILED')
  const parts: string[] = []
  const skipped = new Set(['del', 'moveFrom', 'drawing', 'pict', 'object'])
  let length = 0
  const append = (value: string) => {
    length += value.length
    if (length > MAX_CHARS) throw Error('FILE_EXTRACTION_LIMIT')
    parts.push(value)
  }
  const read = (element: XmlElement, depth: number) => {
    if (depth > 48) throw Error('FILE_EXTRACTION_LIMIT')
    const tag = element.name.startsWith(prefix) ? element.name.slice(prefix.length) : ''
    if (skipped.has(tag)) return
    if (tag === 't') {
      for (const child of element.children) if (child instanceof XmlText) append(child.text)
      return
    }
    if (tag === 'tab') append('\t')
    if (tag === 'br' || tag === 'cr') append('\n')
    for (const child of element.children) if (child instanceof XmlElement) read(child, depth + 1)
    if (tag === 'p') append('\n')
  }
  read(body, 0)
  return parts.join('').trimEnd()
}

let used=false
const memory=setInterval(()=>{if(process.memoryUsage().rss>MAX_RSS){process.send?.({error:'FILE_EXTRACTION_LIMIT'});process.exit(1)}},50)
process.on('message',async(raw:unknown)=>{
  if(used)return;used=true
  const value=raw as {base64:string}|{html:string}|{docx:string}
  if ('html' in value || 'docx' in value) {
    try {
      const text = 'html' in value ? staticHtmlText(value.html, MAX_CHARS) : wordBodyText(Buffer.from(value.docx, 'base64'))
      process.send?.(text.trim() ? {pages:[{pageNumber:1,text}]} : {error:'FILE_NO_TEXT'})
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      const code = (error as NodeJS.ErrnoException)?.code
      process.send?.({error: code === 'ERR_BUFFER_TOO_LARGE' ? 'FILE_EXTRACTION_LIMIT'
        : ['FILE_ENCRYPTED', 'FILE_EXTRACTION_LIMIT'].includes(message) ? message : 'FILE_PARSE_FAILED'})
    } finally {
      clearInterval(memory)
      process.disconnect?.()
    }
    return
  }
  const bytes=Buffer.from(value.base64,'base64')
  const parser=new PDFParse({data:new Uint8Array(bytes),isEvalSupported:false,useWorkerFetch:false,useSystemFonts:false,disableFontFace:true,isOffscreenCanvasSupported:false,isImageDecoderSupported:false,stopAtErrors:true})
  try{
    const info=await parser.getInfo()
    if(info.total<1||info.total>MAX_PAGES)throw new Error('FILE_EXTRACTION_LIMIT')
    const pages:{pageNumber:number;text:string}[]=[];let characters=0
    for(let pageNumber=1;pageNumber<=info.total;pageNumber++){
      const result=await parser.getText({partial:[pageNumber],pageJoiner:'',parseHyperlinks:false})
      const text=result.pages[0]?.text??'';characters+=text.length
      if(characters>MAX_CHARS||process.memoryUsage().rss>MAX_RSS)throw new Error('FILE_EXTRACTION_LIMIT')
      pages.push({pageNumber,text})
    }
    if(!pages.some(p=>p.text.trim()))throw new Error('FILE_NO_TEXT')
    process.send?.({pages})
  }catch(error){
    const name=error instanceof Error?error.name:'',message=error instanceof Error?error.message:''
    process.send?.({error:message==='FILE_EXTRACTION_LIMIT'||message==='FILE_NO_TEXT'?message:/Password/i.test(name)?'FILE_ENCRYPTED':'FILE_PARSE_FAILED'})
  }finally{clearInterval(memory);await parser.destroy().catch(()=>{});process.disconnect?.()}
})
