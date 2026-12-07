import type { WorkbenchArtifactFormat } from '@research-agent-platform/contracts'

const outputNames: Record<WorkbenchArtifactFormat, RegExp> = {
  pptx: /(?<![\w.])(?:pptx?|powerpoint)(?!\w)|幻灯片|演示文稿/iu,
  docx: /(?<![\w.])(?:docx|word)(?!\w)/iu,
  xlsx: /(?<![\w.])(?:xlsx|excel)(?!\w)|工作簿/iu,
  pdf: /(?<!\w)pdf(?!\w)/iu,
  tex: /(?<!\w)(?:latex|tex)(?!\w)/iu,
}
const extensionNames: Record<WorkbenchArtifactFormat, RegExp> = {
  pptx: /\.pptx\b/iu, docx: /\.docx\b/iu, xlsx: /\.xlsx\b/iu, pdf: /\.pdf\b/iu, tex: /\.tex\b/iu,
}
const unsupported = /(?:\.(?:ppt|doc|xls|csv|md|txt|odt|odp|ods|pages|key|numbers|zip|png|svg)|\b(?:csv|markdown|odt|odp|ods|keynote|svg|png|zip)\b)(?!\w)/iu
const fileNoun = /(?:文件|附件)(?!的?(?:列表|名称|路径|地址|内容|格式|大小|信息|版本|目录|清单|摘要))|\b(?:file|attachment)\b/iu
const nonFileResult = /^\s*(?:的?\s*(?:提纲|大纲|结构|思路|文案|内容建议|教程|方法|步骤|怎么|修改意见|模板示例|代码示例)|(?:outline|tips|structure|tutorial)\b)/iu
const creation = /(?:生成|制作|新建|创建|导出|输出|转成|制成|做成|整理成|改成|写成|写一|做(?!法)|交付|\b(?:create|generate|produce|export|make|build|convert\b[^，,。；;\n]{0,120}?\b(?:to|as)|deliver)\b)/iu
const documentWorkspace = '(?:(?:文档|文件)(?:的)?(?:修改(?:和?查看|审阅)?|编辑|修订|审阅)|(?:修改(?:和?查看)?|编辑|修订|审阅)(?:文档|文件))(?:的)?(?:任务|工作区)'
const paperWorkspace = '(?:论文(?:的)?(?:写作|撰写)|(?:写|撰写)论文)(?:的)?工作区'
const workbenchLocation = '(?:(?:在|去)(?:桌面)?工作台(?:上(?:面)?|里(?:面)?)?\\s*)?'
const documentWorkspaceCommand = new RegExp(`^${workbenchLocation}(?:来|做|建|新建|建立|创建|创立|开|开设|安排)(?:一个|一项|个|项)?\\s*${documentWorkspace}$`, 'u')
const createRequestedWorkspace = /^(?:(?:请)?(?:帮|替|给)我|请)\s*(?:建|新建|建立|创建|创立|开|开设)(?:一个|一项|个|项)$/u
const paperWorkspaceCommand = new RegExp(`^${workbenchLocation}(?:建|新建|建立|创建|开|开设|准备)(?:一个|个)?\\s*${paperWorkspace}$`, 'u')
const workspaceMention = new RegExp(`${documentWorkspace}|${paperWorkspace}`, 'u')
const workbench = '(?:桌面)?工作台(?:上(?:面)?|里(?:面)?)?'
const currentAttachment = '(?:(?:这|刚(?:才)?发的|刚(?:才)?读的)(?:个|份)?(?:网页|文件|文档|附件)?|(?:这个|这份|它|原件))'
const webpageEdit = `(?:在|到|去)${workbench}\\s*(?:(?:做|进行)(?:一个|一次|个)?\\s*网页(?:的)?(?:修改|编辑)|(?:修改|改|编辑)(?:一下)?\\s*(?:这个|这份|该)?\\s*网页)`
const attachmentHandoff = `(?:(?:把|将)\\s*${currentAttachment}\\s*)?(?:放|弄|移|转|带|送|拿|搬|加)(?:到|进|入)\\s*${workbench}(?:去)?`
const webpageEditCommand = new RegExp(`^${webpageEdit}$`, 'u')
const attachmentHandoffCommand = new RegExp(`^${attachmentHandoff}$`, 'u')
const attachmentHandoffMention = new RegExp(`${webpageEdit}|${attachmentHandoff}`, 'u')
const requestFor = /^(?:(?:请)?给我|我要|我想要|我需要|i need)\s*(?=一(?:版|份|个|件)|\b(?:a|an)\b|(?:pptx?|powerpoint|word|docx|excel|xlsx|pdf|latex|tex)(?!\w)|文件|工作簿|幻灯片|演示文稿)/iu
const reverseCreation = /(?:做出来|写出来|制作好|生成出来|导出来|准备好|做好)\s*$/u
const nonRequest = /^(?:(?:我想问|请问|先)?(?:你)?(?:是否|能否|能不能|能|可以|会不会|会|支持|如何|怎么)|(?:请|帮我|我想)?(?:解释|说明|介绍|讲讲|告诉我|想了解|研究)\s*(?:如何|怎么|是否|能否|能不能)|(?:假如|如果|假设|比如|例如|举个例子|只是举例|只(?:想了解|想问|是|问|需讨论))|(?:can|could)\s+(?:you|it|the app)\s+|(?:do|does)\s+.+\bsupport\b|(?:how|what|whether|if|suppose|for example|just asking)\b)/iu
const politeRequest = /^(?:请问)?(?:你)?(?:能否|能不能|能|可以)\s*(?:帮我|替我|为我)|^(?:can|could)\s+you\s+help\s+me\b/iu
const withdrawn = /(?:^|[，,。；;\n])\s*(?:但|不过|只是|其实)?\s*(?:请|先|暂时)*\s*(?:(?:不要|不用|别|不必|无需|取消)\s*(?:做|制作|生成|新建|创建|导出|输出|交付|文件|(?:pptx?|docx|xlsx|pdf|tex)\b)|只(?:要|需要)(?:提纲|思路|讨论)|(?:don't|do not)(?:\s+need)?\s+(?:make|generate|create|export)|no\s+file)/iu
const inputExtensions = '(?:pdf|docx?|xlsx?|pptx?|tex|txt|md|csv|html?|odt|odp|ods|png|svg|jpe?g)'
const filenameOnly = new RegExp(`^[^/\\\\<>\\r\\n]{1,180}\\.${inputExtensions}$`, 'iu')
const workspaceLibraryQualifier = /^(?:助理已获准访问的)?资料库(?:里|中)?的\s*/u
const namedSource = new RegExp(`(?:^|[\\s/\\\\、，,;；:：]|以及|和|及|与)(?:["“‘'\x60]([^"”’'\x60/\\\\<>\\r\\n]{1,180}\\.${inputExtensions})["”’'\x60]|([\\p{L}\\p{N}_-][\\p{L}\\p{N}_.()-]{0,150}?\\.${inputExtensions}))(?=$|[^A-Za-z0-9_])`, 'giu')

function unquotedOwnerText(text: string, keepFilenames = false) {
  return text.replace(/^\s*>[^\n]*$|```[\s\S]*?```|`[^`]*`|“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\n]*"|(?<!\w)'[^'\n]*'(?!\w)/gmu,
    quoted => keepFilenames && !quoted.trimStart().startsWith('>') && filenameOnly.test(quoted.slice(1, -1)) ? quoted : '').trim()
}

// A request to arrange a workspace is independent of the intended file format.
// Match a complete current instruction, rather than inferring tool authority
// from a question, a quoted sentence or a reference to an earlier conversation.
export function assistantWorkspaceRequest(text: string): 'document' | 'paper' | 'webpage' | 'handoff' | undefined {
  const owner = unquotedOwnerText(text)
  const polite = /^(?:请问)?(?:你)?(?:能否|能不能|能|可以)\s*(?:帮|替)我\s*/u
  const request = polite.test(owner) ? owner.replace(polite, '').replace(/[。！？!?]+$/u, '').trim() : owner.replace(/[。！!]+$/u, '').trim()
  if (withdrawn.test(request)) return undefined
  const prefix = /^(?:(?:请)?(?:帮|替|给)我|请|我想(?:要)?|我要|我需要)?\s*/u
  const command = request.replace(prefix, '')
  if (documentWorkspaceCommand.test(command)) return 'document'
  if (paperWorkspaceCommand.test(command)) return 'paper'
  if (webpageEditCommand.test(command)) return 'webpage'
  if (attachmentHandoffCommand.test(command)) return 'handoff'
  const [first, second, ...rest] = request.split(/[，,。；;\n]/u).map(part => part.trim()).filter(Boolean)
  if (!rest.length && first && second && assistantWorkspaceRequest(first) === 'document' &&
      (createRequestedWorkspace.test(second) || assistantWorkspaceOriginalName(second))) return 'document'
  // The unquoted form above removes quoted basenames along with quoted prose.
  const [commandText, sourceText, ...tail] = text.split(/[，,。；;\n]/u).filter(part => part.trim())
  if (!tail.length && commandText && sourceText && assistantWorkspaceRequest(commandText) === 'document' && assistantWorkspaceOriginalName(sourceText)) return 'document'
  return undefined
}

/** Only an explicit basename or a direct answer identifying that basename. */
export function assistantWorkspaceOriginalName(text: string): string | undefined {
  const value = workspaceOriginalAnswer(text).replace(workspaceLibraryQualifier, '')
  const quoted = /^(?:“([^”]+)”|「([^」]+)」|《([^》]+)》|"([^"]+)"|`([^`]+)`|'([^']+)')$/u.exec(value)
  const name = (quoted ? quoted.slice(1).find(Boolean)! : value).trim()
  // Spaces are valid in basenames. Sentence punctuation and question forms
  // are not accepted as a file reference without an explicit quoted name.
  const extensions = new RegExp(`\\.${inputExtensions}(?=$|[^A-Za-z0-9_])`, 'giu')
  return filenameOnly.test(name) && !/[<>:"|?*，。！？；、`“”‘’「」『』《》]/u.test(name) && !nonRequest.test(name) &&
    !/^(?:先)?(?:别|不要|不用|取消|不是)/u.test(name) && (quoted || [...name.matchAll(extensions)].length === 1) ? name : undefined
}

function workspaceOriginalAnswer(text: string) {
  return text.trim().replace(/[。！!]+$/u, '').replace(/^(?:(?:要改的(?:文档|文件)?|原件|文件名)\s*(?:是|叫|[：:])|(?:(?:请|帮我)\s*)?(?:修改|编辑|修订|改)|(?:就)?(?:用|是|叫))\s*/u, '')
}

export function assistantWorkspaceNamesLibraryOriginal(text: string) {
  return workspaceLibraryQualifier.test(workspaceOriginalAnswer(text)) && assistantWorkspaceOriginalName(text) !== undefined
}

export function assistantWorkspaceContinuation(text: string): boolean {
  return /^(?:(?:在)?(?:桌面)?工作台(?:上(?:面)?|里(?:面)?)?|(?:还)?没建好(?:的话)?[，,]?\s*我(?:让|请)你(?:来)?建|(?:就|那就)?(?:帮我|你来)(?:新)?建(?:一个|个)?)[。！!]*$/u.test(unquotedOwnerText(text))
}

/** An incidental mention must not fall through to model-generated task creation. */
export function assistantWorkspaceDiscussion(text: string) {
  return (workspaceMention.test(text) || attachmentHandoffMention.test(text)) && !assistantWorkspaceRequest(text)
}

export function assistantAdjacentAttachmentReference(text: string) {
  const owner = unquotedOwnerText(text)
  return /(?:看(?:看|一下)?|读(?:一下)?|阅读|审阅|检查|分析|修改|改(?:一下)?)\s*(?:这个|这份|这篇|刚发的|刚才发的)(?:附件|文件|文档|稿子|文章|论文|网页)?(?=$|[\s，,。！!？?；;：:])/u.test(owner) ||
    /^(?:请|帮我|麻烦你)?\s*(?:看看|看一下|修改|改一下)\s*(?:里面|里头)的(?:内容|文字)/u.test(owner) ||
    /\b(?:look at|read|review|edit|check)\s+this(?=$|[.,!?;\n])/iu.test(owner)
}

const htmlSourceName = /(?<![\w.])(?:html?)(?!\w)|\.html?\b/iu
const htmlSourceReference = /网页|(?:这|该|刚才的)(?:个)?页面|\b(?:webpage|web page)\b/iu
const fileSourceReference = /附件|文件|原件|\b(?:file|attachment)\b/iu
const editAction = /(?:改(?:成|为|到|一下|一版)|改(?=网页|页面|标题|这个|这份|附件|原件)|修改|编辑|修订|更新|调整|替换|换(?:成|为|掉)|更换|移(?:到|至)|设置|删(?:除|掉|去)|去掉|加(?:上|入)|添加|补(?:上|充)|修复|\b(?:edit|change|update|replace|remove|move|add)\b)/iu
const editValue = /(?:改(?:成|为|到)|换(?:成|为)|替换(?:为|成)|更新(?:为|成)|设(?:置|定)(?:为|成)|\b(?:to|with)\b)/iu
const editActionAtStart = new RegExp(`^(?:${editAction.source})`, 'iu')
const editDirective = /^(?:请\s*|麻烦(?:你)?\s*|(?:帮|替|给)我\s*|(?:我想(?:要)?|我要|我需要)\s*|(?:我想请)?你(?:来)?\s*|(?:帮忙|来)\s*)+/u
const editQuestion = /(?:怎么|如何|该不该|能不能|是否|可以不可以)(?:\s*把|\s*将)?|(?:吗|还是[^。！？!?\n]*|好不好|什么[^。！？!?]*|哪(?:个|种|一(?:个|版))[^。！？!?]*|更合适)[。！？!?]*$|^\s*(?:先)?(?:看看|看一下|检查|读|讲|说说|告诉我|提供|列出|建议)/iu
const editWithdrawn = /(?:^|[，,。；;\n])\s*(?:(?:先|暂时|请)\s*)?(?:(?:别|不要|不用|不必|无需|取消|停止)(?:再|去)?\s*(?:修改|编辑|执行|修订|改(?:网页|页面|文件|了|成|为|一下)?)(?!\s*(?:其他|其它|其余|剩余|别的|原件))|(?:算了|先不改)[。！!]?$)/u
const editIntroduction = /^(?:你好|您好|嗨|(?:这是|这里是|附件是|发给你的是).{0,80}|(?:网页|页面|文件|附件|原件)(?:已经|已)?发(?:给你)?了)[！!]?$|^(?:hi|hello)$/iu
const editableElement = /^(?:(?:当前|原来|这个|这份|该)(?:的)?\s*)?(?:(?:网页|页面|附件|文件)(?:的)?\s*)?(?:副?标题|页眉|页脚|样式|颜色|文字|内容|布局|按钮|列表|图片|段落|链接|正文|首行|页头|目录)/u
const unspecifiedEdit = /^(?:(?:把|将)\s*(?:这个|这份|该)?\s*(?:网页|页面|文件|附件|原件)\s*(?:修改|编辑|修订|改(?:一下)?)|(?:修改|编辑|修订|改(?:一下)?)\s*(?:一下)?\s*(?:这个|这份|该)?\s*(?:网页|页面|文件|附件|原件)?)\s*[。！!？?]*$/u

export function isAssistantHtmlFilename(filename: string) {
  return /\.html?$/iu.test(filename)
}

/** Only a current instruction to make an edit can authorize background execution. */
export function assistantPrivateHtmlEditRequest(text: string) {
  const owner = unquotedOwnerText(text, true)
  if (!owner || nonRequest.test(owner) && !politeRequest.test(owner) || withdrawn.test(owner) || editWithdrawn.test(owner)) return undefined
  const [first, ...details] = owner.split(/[，,。；;\n]/u).map(clause => clause.trim())
    .filter(clause => clause && !editIntroduction.test(clause))
  if (!first || nonRequest.test(first) && !politeRequest.test(first)) return undefined
  const command = first.replace(politeRequest, '').trimStart().replace(editDirective, '').replace(/^先\s*/u, '')
  if (editQuestion.test(command) || !editAction.test(command) ||
      (!/^(?:把|将|给|在)/u.test(command) && !editActionAtStart.test(command) && !editableElement.test(command))) return undefined
  if (unspecifiedEdit.test(command) && !details.some(clause => editAction.test(clause) && !editQuestion.test(clause))) return undefined
  const sourceText = owner.slice(0, editValue.exec(owner)?.index ?? owner.length)
  // A filename used as the new title is data, not another original.
  const named = /\.html?(?![\w.])/iu.test(sourceText)
  const target = named || htmlSourceName.test(sourceText) || htmlSourceReference.test(sourceText)
    ? 'html' : fileSourceReference.test(sourceText) ? 'file' : 'unspecified'
  const implicitSource = editableElement.test(command.replace(/^(?:把|将)\s*/u, ''))
  return { target, named, sourceText, implicitSource } as const
}

export function assistantHtmlEditSelection(text: string) {
  const owner = workspaceOriginalAnswer(unquotedOwnerText(text, true).replace(/^就(?=改|修改)/u, ''))
  return /^(?:(?:就)?(?:这|那|刚发的|上面(?:的|这)?)(?:份|个)?(?:原件|文档|文件|附件|网页)?|它)$/u.test(owner)
}

export function assistantHtmlEditCancelled(text: string) {
  return /^(?:(?:先|暂时|请)\s*)?(?:(?:算了|不改了|先不改)|(?:别|不要|不用|不必|无需|取消|停止)(?:再)?\s*(?:改(?:了)?|修改|编辑|这(?:次|项)(?:修改|任务)?|该任务))[。！!]*$/u.test(unquotedOwnerText(text))
}

export function assistantAttachmentDelegation(text: string) {
  const owner = unquotedOwnerText(text)
  if (!owner || (nonRequest.test(owner) && !politeRequest.test(owner)) || withdrawn.test(owner)) return false
  return /(?:持续|长期)\s*(?:负责|跟进|盯|推进|整理|处理|维护)|(?:交给你|委托(?:给)?你|由你|你来).{0,36}(?:负责|跟进|持续|推进|安排|完成|交付|成稿|执行)|(?:建|创建|新建|建立|开|安排|拆成|分成)(?:一个|个|一项|几项)?(?:正式)?(?:工作|待办|协作)?任务|(?:在|去)(?:桌面)?工作台.{0,20}(?:建|做|修改|编辑|处理|执行)|\b(?:delegate|assign|track|manage|follow up on)\b.{0,60}\b(?:task|project|work|this|file)\b|\b(?:create|set up) (?:a |the )?(?:task|project|workspace)\b/iu.test(owner)
}

/** Project authority comes from the current owner message, independent of any model output. */
export function workbenchArtifactRequest(text: string): { format: WorkbenchArtifactFormat | null } | undefined {
  const request = unquotedOwnerText(text)
  if (!request || (nonRequest.test(request) && !politeRequest.test(request)) || withdrawn.test(request)) return undefined

  const formats = new Set<WorkbenchArtifactFormat>()
  let asksForFile = false, unsupportedFormat = false
  for (const part of request.split(/[，,。；;\n]/u)) {
    const clause = part.trim()
    const verb = creation.exec(clause) ?? requestFor.exec(clause)
    if (!verb) continue
    const target = clause.slice(verb.index + verb[0].length).split(/(?:用于|用来|并根据|\b(?:using|from|based on)\b)/iu, 1)[0]!
    const beforeVerb = reverseCreation.test(clause) && /把|将/u.test(clause.slice(0, verb.index)) ? clause.slice(0, verb.index) : ''
    const hasFileNoun = fileNoun.test(target)
    const hasUnsupportedFormat = unsupported.test(target)
    asksForFile ||= hasFileNoun || hasUnsupportedFormat
    unsupportedFormat ||= hasUnsupportedFormat
    for (const [format, pattern] of Object.entries(outputNames) as Array<[WorkbenchArtifactFormat, RegExp]>) {
      // A named file is distinct from a request for its outline, and a source
      // format mentioned before conversion does not select the output format.
      const match = extensionNames[format].exec(target) ?? pattern.exec(target)
      if (pattern.test(beforeVerb) || extensionNames[format].test(beforeVerb) || (match && !nonFileResult.test(target.slice(match.index + match[0].length)))) formats.add(format)
    }
  }
  if (formats.size === 1 && !unsupportedFormat) return { format: [...formats][0]! }
  if (formats.size || asksForFile) return { format: null }
  return undefined
}

export function workbenchRequestedMaterials(text: string): { selectedFiles?: 'one' | 'multiple'; groupTemplate: boolean; namedFiles?: string[]; includesInputPath?: boolean } {
  const request = unquotedOwnerText(text, true).split(/[，,。；;\n]/u).filter(clause => !/^\s*(?:请|先)?\s*(?:不用|无需|不需要|不要|别|without\b)/iu.test(clause)).join(' ')
  const groupTemplate = /(?:课题组|组里|团队|实验室)(?:的|专用|统一)?\s*(?:模板|母版)|(?:使用|用|参考|依据|按)\s*(?:现有)?组会(?:模板|母版)|\b(?:team|group|lab)(?:'s)?\s+(?:template|master)\b/iu.test(request)
  const multiple = /(?:这|那|上述|已选的?)\s*(?:[两二三四五六七八九几]|[2-9]|\d{2,})\s*(?:篇|份|个|项)|(?:这|那|这些|那些|已选的?)\s*(?:几|多)\s*(?:篇|份|个)|(?:这些|那些)(?:论文|资料|文件|文档)|\b(?:these|those|both|selected)\s+(?:papers|documents|files|sources)\b/iu.test(request)
  const referenced = /(?:这|那|上述|已选的?|所选的?|我(?:已)?(?:上传|发过)的?)\s*一?(?:篇|份|个)?\s*(?:论文|稿子|文稿|文件|资料|文档|报告|PDF)|(?:使用|用|按|依据|根据|参考)\s*(?:聊天中的?|我发的)?\s*附件|\b(?:this|that|selected|attached)\s+(?:paper|draft|document|file|source|pdf)\b/iu.test(request)
  const outputVerb = creation.exec(request)
  const prefix = request.slice(0, outputVerb?.index ?? 0)
  const source = [prefix.match(/(?:把|将|使用|参考|依据|根据|基于|沿用|用|按)\s*(.+)$/u)?.[1], request.match(/\b(?:using|from|based on)\s+(.+)$/iu)?.[1]].filter(Boolean).join(' ')
  const matches = [...source.matchAll(namedSource)]
  const namedFiles = [...new Set(matches.map(match => (match[1] ?? match[2])!))]
  const includesInputPath = matches.some(match => /^[\\/]/u.test(match[0]) || /^[a-z]:/iu.test(match[1]??'') || /^:/u.test(match[0]) && /(?:^|[\s"“'])[a-z]$/iu.test(source.slice(0,match.index)))
  return {
    ...(multiple || namedFiles.length > 1 ? { selectedFiles: 'multiple' } : referenced || namedFiles.length ? { selectedFiles: 'one' } : {}),
    groupTemplate,
    ...(namedFiles.length ? { namedFiles } : {}),
    ...(includesInputPath ? { includesInputPath } : {}),
  }
}

export const assistantWorkbenchProjectSystem = 'When currentRequest explicitly asks you to produce a native file, use kind:"project" and project.workbench:{format:"pptx"|"docx"|"xlsx"|"pdf"|"tex",instructions:string,acceptanceCriteria:string}, with commitments:[] if there are no separate text assignments. Use the confirmed output format in workbenchRequest. Never use an ordinary text work task as a substitute. If materials are missing, say so or specify which attachments or approved workspace selections are needed. Do not invent inputs, transfer, execution or a file. Only currentRequest authorizes this operation.'
