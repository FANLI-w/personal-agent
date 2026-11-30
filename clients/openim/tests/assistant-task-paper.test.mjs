import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/research/assistant-task-paper.ts', import.meta.url), 'utf8');
const module = { exports: {} };
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module, exports: module.exports });
const { selectedTaskPapers, taskPaperCandidates } = module.exports;
const card = (taskId, title, extra = {}) => ({
  taskId, title, source: 'research_task', status: 'in_progress', allowedActions: ['submit'], ...extra,
});

test('the task picker lists eligible tasks and omits summary-only or closed records', () => {
  const a = card('friday', '周五组会准备');
  const b = card('monday', '周一组会');
  const c = card('unavailable', '公开组会准备', { summaryOnly: true });
  const personal = card('personal', '备选组会', { source: 'personal_task', allowedActions: ['run'] });
  const closed = card('finished', '上周组会', { status: 'completed' });
  assert.deepEqual(Array.from(taskPaperCandidates([a, b, c, personal, closed]), c => c.taskId), ['friday', 'monday', 'personal']);
});

test('the action consumes only exact PDF selections with repo and pinned commit', () => {
  const revision = 'a'.repeat(40), repository = 'https://github.com/demo/papers.git';
  const paper = { kind: 'git_file', id: 'papers/one.pdf', label: 'one.pdf', repository, revision };
  const papers = selectedTaskPapers({ selections: [paper, paper,
    { ...paper, id: 'papers/readme.md' }, { ...paper, id: 'papers/no-repo.pdf', repository: undefined },
    { ...paper, id: 'papers/no-ver.pdf', revision: 'main' }, { ...paper, kind: 'other' },
  ] });
  assert.deepEqual(Array.from(papers, item => [item.path, item.revision, item.repository]), [[paper.id, revision, repository]]);
});

test('native import requires confirmation and late receipts remain in the original account', async () => {
  const component = await readFile(new URL('../src/research/AssistantTaskPaperAction.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(component, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  for (const switchAccount of [false, true]) {
    let currentRoute = true, currentGeneration = 1, saved = 0, stateIndex = 0, writes = 0, finish;
    const result = new Promise(resolve => { finish = resolve; });
    const jsx = (type, props) => ({ type, props });
    const imports = {
      antd: { Alert: 'Alert', Button: 'Button', Select: 'Select', Space: 'Space' },
      react: { useState: initial => { const index = stateIndex++; return [initial, value => { if (index === 1 && value?.items) ++saved; }]; }, useRef: initial => ({ current: initial }), useLayoutEffect: effect => effect() },
      'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
      'react-router-dom': { Link: 'Link' },
      './assistant-task-paper': module.exports,
      './useResearchRead': { useResearchRead: () => ({ data: [{ ...card('friday', '周五组会准备'), id: 'card', owner: { displayName: '示例' } }] }) },
      './usePersonalOperation': { usePersonalOperation: () => ({ actorId: 'member_A', generation: 1, scope: 'task', capture: () => ({ isCurrent: () => currentRoute }) }) },
      './store': { useResearchStore: { getState: () => ({ generation: currentGeneration, actor: { member: { id: 'member_A' } } }) } },
    };
    const compiled = { exports: {} };
    vm.runInNewContext(code, {
      module: compiled, exports: compiled.exports, require: name => imports[name] ?? {},
      window: { electronAPI: { localDsh: { taskImportTeamPapers: (target, papers, actorId) => {
        assert.equal(target.taskId, 'friday'); assert.equal(target.kind, 'research');
        assert.equal(papers[0].path, 'papers/demo.pdf'); assert.equal(actorId, 'member_A');
        ++writes; return result;
      } } } },
    });
    const tree = compiled.exports.AssistantTaskPaperAction({
      papers: [{ kind: 'git_file', path: 'papers/demo.pdf', label: 'demo.pdf', revision: 'a'.repeat(40), repository: 'https://github.com/demo/papers.git' }],
      onClose() {},
    });
    const find = node => Array.isArray(node) ? node.flatMap(find) : node && typeof node === 'object' ? [node, ...find(node.props.children), ...find(node.props.description)] : [];
    const button = find(tree).find(node => node.props.children === '确认加入任务资料');
    assert.equal(writes, 0);
    button.props.onClick();
    assert.equal(writes, 1);
    currentRoute = false;
    if (switchAccount) ++currentGeneration;
    finish([{ filename: 'demo.pdf', existing: false }]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saved, switchAccount ? 0 : 1);
  }
});
