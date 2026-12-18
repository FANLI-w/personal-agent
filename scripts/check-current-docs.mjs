import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const site = 'https://deepchat.acceptcat.com/'
const releases = 'https://github.com/luoyan96/personal-agent/releases/tag/'
const paths = {
  readme: 'README.md',
  productStatus: 'docs/product-status.md',
  currentState: 'docs/current-state.md',
  website: 'site/deepchat/index.html',
}

function section(text, heading) {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => line.trimEnd() === heading)
  if (start < 0) return ''
  const end = lines.findIndex((line, index) => index > start && /^#{1,2} /.test(line))
  return lines.slice(start + 1, end < 0 ? lines.length : end).join('\n')
}

function attribute(attributes, name) {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, 'i').exec(attributes)
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? ''
}

function htmlLinks(text) {
  return Array.from(text.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi), ([, attributes, label]) => ({
    url: attribute(attributes, 'href'),
    describedBy: attribute(attributes, 'aria-describedby').split(/\s+/),
    label: label.replace(/<[^>]*>/g, ''),
  }))
}

function markdownLinks(text) {
  return Array.from(text.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g), ([, label, url]) => ({ url, label }))
}

function versions(text) {
  return text.match(/\b\d+\.\d+\.\d+\b/g) ?? []
}

function windowsRow(baseline) {
  const rows = baseline.split('\n').filter((line) => /^\|\s*Windows x64\s*\|/.test(line))
  return rows.length === 1 ? rows[0] : ''
}

function textById(text, id) {
  if (!id) return ''
  for (const match of text.matchAll(/<([a-z][\w-]*)\b([^>]*)>/gi)) {
    const [tag, name, attributes] = match
    if (attribute(attributes, 'id') === id) {
      return text.slice(match.index + tag.length).split(`</${name}>`, 1)[0].replace(/<[^>]*>/g, '')
    }
  }
  return ''
}

export function checkCurrentDocs({ readme, productStatus, currentState, website }) {
  const errors = []
  const baseline = section(currentState, '## 线上基线')
  const publishedWindows = windowsRow(baseline)
  const windowsCell = publishedWindows.split('|')[2]?.trim() ?? ''
  const windowsMatch = /^\[(\d+\.\d+\.\d+)\]\(([^)]+)\)$/.exec(windowsCell)
  if (!windowsMatch) return [`${paths.currentState}: expected one Windows x64 release link in the 线上基线 table`]

  const [, windowsVersion, baselineRelease] = windowsMatch
  const release = `${releases}v${windowsVersion}`
  if (baselineRelease !== release) errors.push(`${paths.currentState}: expected Windows x64 release to link to ${release}`)

  const androidRow = baseline.split('\n').find((line) => /^\|\s*Android ARM64\s*\|/.test(line))
  const [androidVersion] = versions(androidRow?.split('|')[2] ?? '')
  if (!androidVersion) errors.push(`${paths.currentState}: expected Android ARM64 version in the 线上基线 table`)

  const readmeIntro = readme.split(/^## /m, 1)[0]
  const productIntro = productStatus.split(/^\|/m, 1)[0]
  const readmeLinks = htmlLinks(readmeIntro).concat(markdownLinks(readmeIntro))
  const websiteLinks = htmlLinks(website)

  function expectUrl(urls, expectedUrl, path) {
    if (!urls.includes(expectedUrl)) errors.push(`${path}: expected link to ${expectedUrl}`)
  }

  function expectRelease(urls, path) {
    expectUrl(urls, release, path)
    if (urls.some((url) => url.startsWith(releases) && url !== release)) {
      errors.push(`${path}: release links in the current section must point to ${release}`)
    }
  }

  function expectDownload(links, expectedUrl, version, kind, path, page) {
    const asset = kind === 'Windows' ? /(?:^|\/)DeepChat_[^/]+\.exe(?:[?#]|$)/i : /(?:^|\/)DeepChat-[^/]+\.apk(?:[?#]|$)/i
    const candidates = page
      ? links.filter(({ describedBy }) => describedBy.includes(`${kind.toLowerCase()}-version`))
      : links.filter(({ url }) => asset.test(url))
    const matching = candidates.filter(({ url }) => {
      try {
        return new URL(url, page ? site : undefined).href === expectedUrl
      } catch {
        return false
      }
    })
    if (matching.length === 0 || matching.length !== candidates.length) {
      errors.push(`${path}: expected current ${kind} download to link to ${expectedUrl}`)
      return
    }
    for (const link of matching) {
      const description = page ? link.describedBy.map((id) => textById(page, id)).join(' ') : ''
      const shown = versions(`${link.label} ${description}`)
      if ((page && !shown.length) || shown.some((number) => number !== version)) {
        errors.push(`${path}: expected ${kind} download to display version ${version}`)
        return
      }
    }
  }

  const readmeUrls = readmeLinks.map(({ url }) => url)
  const productUrls = markdownLinks(productIntro).map(({ url }) => url)
  expectUrl(markdownLinks(publishedWindows).map(({ url }) => url), site, paths.currentState)
  expectUrl(readmeUrls, site, paths.readme)
  expectUrl(productUrls, site, paths.productStatus)
  expectRelease(readmeUrls, paths.readme)
  expectRelease(productUrls, paths.productStatus)
  expectUrl(websiteLinks.map(({ url }) => url), release, paths.website)
  const navigationLinks = Array.from(website.matchAll(/<nav\b[^>]*>([\s\S]*?)<\/nav>/gi), ([, content]) => htmlLinks(content)).flat()
  if (navigationLinks.some(({ url }) => url.startsWith(releases) && url !== release)) {
    errors.push(`${paths.website}: release links in the navigation must point to ${release}`)
  }
  const updateVersions = versions(textById(website, 'updates-title'))
  if (updateVersions.some((version) => version !== windowsVersion)) {
    errors.push(`${paths.website}: expected the update heading to display version ${windowsVersion}`)
  }

  const downloads = [{ kind: 'Windows', version: windowsVersion, fileName: `DeepChat_${windowsVersion}.exe` }]
  if (androidVersion) downloads.push({ kind: 'Android', version: androidVersion, fileName: `DeepChat-${androidVersion}-preview-arm64.apk` })
  for (const { kind, version, fileName } of downloads) {
    const shown = versions(productIntro.match(new RegExp(`\\b${kind}\\b[^。；\\n]*`))?.[0] ?? '')
    if (shown[0] !== version) errors.push(`${paths.productStatus}: expected ${kind} version ${version}`)
    const url = `${site}download/${fileName}`
    expectDownload(readmeLinks, url, version, kind, paths.readme)
    expectDownload(websiteLinks, url, version, kind, paths.website, website)
  }
  return errors
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const documents = await Promise.all(Object.entries(paths).map(async ([name, path]) =>
    [name, await readFile(new URL(`../${path}`, import.meta.url), 'utf8')],
  ))
  const errors = checkCurrentDocs(Object.fromEntries(documents))
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  } else {
    console.log('Current release versions and download links agree across the release documents and website source.')
  }
}
