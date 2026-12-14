import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

async function load(sourcePath) {
  const source = await readFile(new URL(sourcePath, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    URL,
    require: (name) => name.endsWith(".scss") ? {} : require(name),
  });
  return module.exports;
}

const { default: SafeMessageMarkdown } = await load("../src/research/SafeMessageMarkdown.tsx");
const { selectedMessageText } = await load("../src/research/chat-message-copy.ts");
const render = (text) => renderToStaticMarkup(React.createElement(SafeMessageMarkdown, { text }));
const managerCode = `RAP-${"ab_cd_Ef-".padEnd(43, "A")}`;
const bootstrapCode = `RAP-${"_ab-CD".padEnd(31, "Z")}_`;

test("a rendered selection copies every character of a manager invite", () => {
  const markup = render(`邀请码：${managerCode}。`);
  const renderedText = markup.replace(/<[^>]+>/g, "");
  const start = renderedText.indexOf("RAP-");
  const end = renderedText.indexOf("。", start);
  const textNode = {};
  const selection = {
    isCollapsed: false,
    rangeCount: 1,
    getRangeAt: () => ({ startContainer: textNode, endContainer: textNode }),
    toString: () => renderedText.slice(start, end),
  };

  assert.equal(markup, `<div class="safe-message-markdown "><p>邀请码：${managerCode}。</p></div>`);
  assert.equal(selectedMessageText({ contains: (node) => node === textNode }, selection), managerCode);
});

test("multiple invite codes keep adjacent and surrounding Markdown formatting", () => {
  const input = `_说明_：__${managerCode}__，_${bootstrapCode}_；${managerCode}**备用**。`;
  assert.ok(render(input).includes(
    `<p><em>说明</em>：<strong>${managerCode}</strong>，<em>${bootstrapCode}</em>；${managerCode}<strong>备用</strong>。</p>`,
  ));
});

test("invite codes retain their source characters in link labels, targets, quotes and code spans", () => {
  const href = `https://example.com/${managerCode}`;
  const input = `> [使用 ${managerCode}](${href}) 或 \`${bootstrapCode}\`\n\n\`\`\`\n${managerCode}\n\`\`\``;
  const markup = render(input);
  assert.ok(markup.includes(
    `<blockquote><a href="${href}" target="_blank" rel="noopener noreferrer">使用 ${managerCode}</a> 或 <code>${bootstrapCode}</code></blockquote>`,
  ));
  assert.ok(markup.includes(`<pre aria-label="代码"><code>${managerCode}</code></pre>`));
});
