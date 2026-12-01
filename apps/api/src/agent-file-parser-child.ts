// A disposable process: no account credentials, URL loading, rendering or OCR.
import { PDFParse } from 'pdf-parse'
import { Parser } from 'htmlparser2'

const MAX_PAGES=200, MAX_CHARS=200000, MAX_RSS=256*1024*1024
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

let used=false
const memory=setInterval(()=>{if(process.memoryUsage().rss>MAX_RSS){process.send?.({error:'FILE_EXTRACTION_LIMIT'});process.exit(1)}},50)
process.on('message',async(raw:unknown)=>{
  if(used)return;used=true
  const value=raw as {base64:string}|{html:string}
  if ('html' in value) {
    try {
      const text = staticHtmlText(value.html, MAX_CHARS)
      process.send?.(text ? {pages:[{pageNumber:1,text}]} : {error:'FILE_NO_TEXT'})
    } catch (error) {
      process.send?.({error:error instanceof Error && error.message === 'FILE_EXTRACTION_LIMIT' ? error.message : 'FILE_PARSE_FAILED'})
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
