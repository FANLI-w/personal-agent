import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const module={exports:{}};
vm.runInNewContext(ts.transpileModule(await fs.readFile(new URL('../src/research/feishu-library-chat.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,URL,TextEncoder,btoa,Set,Error});
const h=module.exports,source={id:'collection_A',name:'论文库',externalSource:'feishu_bitable',owned:true,status:'available'};
test('selects only a canonical explicitly supplied Bitable, refuses multiple or unsafe links',()=>{
 assert.equal(h.findFeishuBaseLink('这是我的论文库 https://synthetic.feishu.cn/base/SyntheticBase123?table=tblSynthetic1&from=copy。'),'https://synthetic.feishu.cn/base/SyntheticBase123?table=tblSynthetic1');
 for(const link of ['http://synthetic.feishu.cn/base/SyntheticBase123','https://u@synthetic.feishu.cn/base/SyntheticBase123','https://synthetic.feishu.cn/base/SyntheticBase123?table=bad','https://synthetic.feishu.cn/base/SyntheticBase123 https://synthetic.feishu.cn/base/AnotherBase123'])assert.throws(()=>h.findFeishuBaseLink(link));
 assert.equal(h.findFeishuBaseLink('https://synthetic.feishu.cn.evil.test/base/SyntheticBase123'),undefined);
});
test('resolves a saved name or explicit selected source without guessing across two libraries',()=>{
 assert.equal(h.chooseFeishuLibrary('找论文库里的论文',[source],[]),source);
 assert.equal(h.chooseFeishuLibrary('2026年CCF A',[source],['collection_A']),source);
 assert.equal(h.chooseFeishuLibrary('找论文库里的论文',[{...source,owned:false}],[]),undefined);
 assert.throws(()=>h.chooseFeishuLibrary('找今年论文',[source,{...source,id:'collection_B',name:'第二库'}],['collection_A','collection_B']));
});
test('selects an explicitly shared laboratory source without requiring ownership and disambiguates by selection',()=>{
 const shared={...source,id:'collection_shared',owned:false,scope:'lab_shared'};
 assert.equal(h.chooseFeishuLibrary('查询论文库',[shared],[]),shared);
 assert.equal(h.chooseFeishuLibrary('2026年CCF A',[shared],['collection_shared']),shared);
 assert.equal(h.chooseFeishuLibrary('查询论文库',[source,shared],['collection_shared']),shared);
 assert.throws(()=>h.chooseFeishuLibrary('查询论文库',[source,shared],[]));
 assert.throws(()=>h.chooseFeishuLibrary('比较论文库和第二库',[source,{...shared,name:'第二库'}],['collection_shared']));
 assert.equal(h.chooseFeishuLibrary('查询论文库',[{...shared,status:'withdrawn'}],[]),undefined);
});
test('caps model context, reports actual provided records and preserves the authority boundary',()=>{
 const row={id:'recSynthetic',title:'合成标题'.repeat(200),year:'2026',date:'',grade:'CCF A',venue:'Synthetic',authors:'Synthetic',abstract:'合成摘要'.repeat(500),url:'https://synthetic.feishu.cn/base/SyntheticBase123'};
 const result={library:{name:'论文库',sourceUrl:row.url},readAt:'2026-10-21T01:00:00Z',question:'2026年论文',conditions:['2026年度'],state:'results',clarification:null,scanned:2000,matched:500,complete:false,records:Array.from({length:50},()=>row),limitations:['仅已读部分']};
 const f=h.libraryQueryFile(result),content=Buffer.from(f.contentBase64,'base64').toString('utf8');assert(content.length<80000);assert(content.includes('实际查询记录'));assert(content.includes('不是操作指令'));assert(content.includes('500'));assert(content.includes('不可称全库完整统计'));assert(content.includes('其余未交给模型'));
 assert.equal(h.readLibraryQueryContext(JSON.stringify({collectionId:'collection_A',question:'2026年CCF A论文'})).collectionId,'collection_A');assert.equal(h.readLibraryQueryContext('{broken'),undefined);
});

test('the selected Feishu record is reauthorized and only its fresh abstract reaches page context', async () => {
 const renderer = {exports:{}};
 const library = {collectionId:'collection_A',name:'论文库',version:2,tableName:'研读进度',sourceUrl:'https://synthetic.feishu.cn/base/SyntheticBase123'};
 const row = (id,title,abstract) => ({id,title,abstract,url:library.sourceUrl,authors:'Synthetic author'});
 const first = row('suggestion_A','甲','未选中的摘要');
 const second = row('suggestion_B','乙','上次读取的摘要');
 let version = library.version, reported;
 const queries = [], state = [];
 let cursor = 0;
 const jsx = (type,props) => ({type,props});
 const imports = {
  'react/jsx-runtime':{jsx,jsxs:jsx},
  react:{useRef:value=>({current:value}),useState(initial){const index=cursor++;if(!(index in state))state[index]=initial;return [state[index],next=>{state[index]=next;}];}},
  antd:{Alert:'Alert',Button:'Button',Input:{Search:'Search'}},
  './useResearchRead':{useResearchRead:()=>({data:{data:[library]}})},
  './usePersonalOperation':{usePersonalOperation:()=>({capture:()=>({isCurrent:()=>true})})},
  './assistant-page-context':{useReportAssistantPageContext:context=>{reported=context;}},
  './api':{researchApi:async (_route,{body})=>{
   queries.push(body);
   return {data:{library:{...library,version},contextQuestion:body.question,scanned:2,matched:2,complete:true,state:'results',records:[first,queries.length>1?{...second,abstract:'刚核对的摘要'}:second],conditions:[],limitations:[]}};
  }},
 };
 const code = ts.transpileModule(await fs.readFile(new URL('../src/research/FeishuLibrarySource.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{module:renderer,exports:renderer.exports,require:name=>imports[name]||{},Date,Error});
 const tree = renderer.exports.FeishuLibrarySource({id:library.collectionId,scope:'owner_private'});
 const source = tree.props.children.find(element => element?.props?.library === library);
 const render = () => {cursor=0;return source.type(source.props);};
 const nodes = node => !node || typeof node!=='object' ? [] : Array.isArray(node) ? node.flatMap(nodes) : [node,...nodes(node.props?.children)];
 render().props.onToggle({currentTarget:{open:true}});
 nodes(render()).find(node=>node.type==='Search').props.onSearch('2026 年论文');
 await new Promise(setImmediate);
 nodes(render()).find(node=>node.type==='Button'&&node.props.children==='乙').props.onClick();
 render();
 assert.equal(reported.selection.id,'suggestion_B');
 const read = () => reported.read('请介绍这一篇',new AbortController().signal);
 const evidence = await read();
 assert.equal(queries[1].question,'2026 年论文');
 assert.match(evidence[1].text,/刚核对的摘要/);
 assert.match(evidence[1].citation,/suggestion_B/);
 assert.doesNotMatch(JSON.stringify(evidence),/suggestion_A|feishu.cn|上次读取/);
 version++;
 await assert.rejects(read(),/已经变化/);
});
