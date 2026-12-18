import assert from 'node:assert/strict'
import test from 'node:test'
import { checkCurrentDocs } from './check-current-docs.mjs'

const site = 'https://deepchat.acceptcat.com/'
const releases = 'https://github.com/luoyan96/personal-agent/releases/tag/'

function fixture(version = '1.0.30') {
  const release = `${releases}v${version}`
  return {
    readme: `# DeepChat
<a href="${site}">产品官网</a>
<a href="${site}download/DeepChat_${version}.exe">下载 Windows 版 · ${version}</a>
<a href="${site}download/DeepChat-0.4.0-preview-arm64.apk">Android 预览版</a>
<a href="${release}">发布说明</a>
## 较旧版本
<a href="${releases}v1.0.29">发布说明</a>`,
    productStatus: `# DeepChat 版本与试用说明
Windows x64 正式版为 **${version}**。Android 是 **0.4.0 ARM64 预览版**。[官网](${site}) · [Windows 发布说明](${release})
| 场景 | 已有入口 |
| 1.0.29 | [Windows 发布说明](${releases}v1.0.29) |`,
    currentState: `# DeepChat 当前状态
## 线上基线
| 端或服务 | 版本 | 发布证据 |
| Windows x64 | [${version}](${release}) | [官网](${site}) |
| Android ARM64 | 0.4.0 预览版 | 已发布 |
| 广州 API 与 worker | 契约 0.69.0 | 已部署 |
## 开发去向
| Windows x64 | 1.0.99 | 仅本地开发 |`,
    website: `
<nav><a href="${release}">版本变化</a></nav>
<h2 id="updates-title">Windows ${version} 更新</h2>
<a download href='./download/DeepChat_${version}.exe' aria-describedby="windows-version">Windows</a>
<p class="version" id="windows-version">${version} · x64</p>
<a aria-describedby="android-version android-note" href="./download/DeepChat-0.4.0-preview-arm64.apk">Android</a>
<p id="android-version">0.4.0 预览版</p>
<p id="android-note">仅支持 ARM64</p>`,
  }
}

test('uses the published baseline and skips unrelated releases and candidate versions', () => {
  const docs = fixture()
  docs.website += `<a href="${releases}v1.0.29">历史发布</a>
<a href="./download/DeepChat_1.0.29.exe">下载旧版</a>`
  assert.deepEqual(checkCurrentDocs(docs), [])
  assert.deepEqual(checkCurrentDocs(fixture('2.1.3')), [])
})

test('reports a stale Windows download even when its label agrees', () => {
  const docs = fixture()
  docs.readme = docs.readme.replace('DeepChat_1.0.30.exe', 'DeepChat_1.0.29.exe')
  assert.deepEqual(checkCurrentDocs(docs), [
    `README.md: expected current Windows download to link to ${site}download/DeepChat_1.0.30.exe`,
  ])
})

test('reports stale version text, release links and homepage links where they occur', () => {
  const docs = fixture()
  docs.readme = docs.readme.replace(site, 'https://chat.acceptcat.com/deepchat/')
  docs.productStatus = docs.productStatus.replace('**1.0.30**', '**1.0.29**')
  docs.currentState = docs.currentState.replace(`${releases}v1.0.30`, `${releases}v1.0.29`)
  assert.deepEqual(checkCurrentDocs(docs), [
    `docs/current-state.md: expected Windows x64 release to link to ${releases}v1.0.30`,
    `README.md: expected link to ${site}`,
    'docs/product-status.md: expected Windows version 1.0.30',
  ])
})

test('accepts refreshed labels and reordered HTML attributes', () => {
  const docs = fixture()
  docs.readme = docs.readme
    .replace('产品官网', '官方网站')
    .replace('下载 Windows 版 · 1.0.30', '下载桌面版')
    .replace('发布说明', '这次更新了什么')
    .replace(`<a href="${site}">`, `<a target="_blank" href='${site}' rel="noopener">`)
  docs.productStatus = docs.productStatus
    .replace('Windows x64 正式版为 **1.0.30**', 'Windows 桌面版 **1.0.30** 已发布')
    .replace('[官网]', '[官方网站]')
  docs.website = docs.website.replace('class="version" id=', 'id=')
  assert.deepEqual(checkCurrentDocs(docs), [])
})

test('reports stale website display text and an Android download mismatch', () => {
  const docs = fixture()
  docs.website = docs.website.replace('1.0.30 · x64', '1.0.29 · x64')
    .replace('./download/DeepChat-0.4.0-preview-arm64.apk', './download/DeepChat-0.3.0-preview-arm64.apk')
  assert.deepEqual(checkCurrentDocs(docs), [
    'site/deepchat/index.html: expected Windows download to display version 1.0.30',
    `site/deepchat/index.html: expected current Android download to link to ${site}download/DeepChat-0.4.0-preview-arm64.apk`,
  ])
})

test('reports a stale navigation release link and update heading even if download links agree', () => {
  const docs = fixture()
  docs.website += `<nav><a href="${releases}v1.0.29">页脚发布说明</a></nav>`
  docs.website = docs.website.replace('Windows 1.0.30 更新', 'Windows 1.0.29 更新')
  assert.deepEqual(checkCurrentDocs(docs), [
    `site/deepchat/index.html: release links in the navigation must point to ${releases}v1.0.30`,
    'site/deepchat/index.html: expected the update heading to display version 1.0.30',
  ])
})

test('rejects a missing or ambiguous published baseline', () => {
  const docs = fixture()
  docs.currentState = docs.currentState.replace('## 线上基线', '## 历史记录')
  assert.match(checkCurrentDocs(docs)[0], /expected one Windows x64 release link/)

  const duplicate = fixture()
  duplicate.currentState = duplicate.currentState.replace(
    /^\| Windows x64 .*$/m,
    (row) => `${row}\n${row}`,
  )
  assert.match(checkCurrentDocs(duplicate)[0], /expected one Windows x64 release link/)
})
