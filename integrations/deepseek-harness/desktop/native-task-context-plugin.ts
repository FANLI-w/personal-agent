/** Official local Cordis extension, loaded by the launch overlay. Private text
 * stays in memory and is keyed by the exact DSH Session, never by cwd. */
export const nativeTaskContextPlugin = String.raw`
export const name = 'acceptcat-task-context';
export function apply(ctx, config) {
  const contexts = new Map();
  const feedback = new Map();
  const managedJob = id => typeof id === 'string' && id.startsWith('acceptcat-job-');
  const writingTool = 'acceptcat_workbench_write';
  const sourcesTool = 'acceptcat_workbench_sources';
  const scopes = new Map();
  const managedMask = new WeakSet();
  const call = async (operation, body) => {
    const response = await fetch(config.baseURL + '/acceptcat/' + operation, {
      method:'POST', headers:{'content-type':'application/json',authorization:'Bearer '+process.env.ACCEPTCAT_DSH_TOKEN},
      body:JSON.stringify(body), signal:AbortSignal.timeout(25000), redirect:'error',
    });
    if(!response.ok)throw Error('DeepChat 任务背景当前不可核验，请重新连接任务。');
    return response.json();
  };
  ctx.inject(['systemPrompt'], scope => scope.effect(() => scope.systemPrompt.context({
    name:'acceptcat:task-context', order:70,
    text:assembly=>contexts.get(assembly.scope?.session?.id)||'',
  })));
  ctx.inject(['tools'], scope => {
    const toolOutput={schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]};
    const text={type:'string'};
    const finish=scope.tools.guard(exec => {
      const id=exec.agent?.session?.id;
      const selected=exec.name===writingTool||exec.name===sourcesTool;
      if(managedJob(id)) return selected&&scopes.has(id)?undefined:'该助理任务只可读取已授权的任务资料并写入指定的一份成果。';
      if(selected) return '这项工具只在服务已授权的助理工作台任务中可用。';
    });
    const sources=scope.tools.register({name:sourcesTool,description:'读取这次助理工作台任务已授权的资料片段。',
      parameters:{type:'object',properties:{},additionalProperties:false},output:toolOutput,
      execute:async(_args,exec)=>JSON.stringify(await call('task-sources',{sessionId:exec.agent.session.id}))});
    const writer=scope.tools.register({name:writingTool,description:'把已检查的最终内容保存为本任务预先指定的一份实际工作台文件。PPTX 的每节为一张幻灯片，XLSX 使用 rows，其余使用 sections。仅可保存一份成果。',
      parameters:{type:'object',properties:{title:text,sections:{type:'array',items:{type:'object',properties:{title:text,body:text},required:['title','body'],additionalProperties:false}},
        rows:{type:'array',items:{type:'array',items:text}}},required:['title'],additionalProperties:false},output:toolOutput,
      execute:async(document,exec)=>{
        exec.signal.throwIfAborted();
        return JSON.stringify(await call('task-output',{sessionId:exec.agent.session.id,document}));
      }});
    let stopped=false, retry;
    const announce=()=>{void call('task-worker-ready',{version:1}).catch(()=>{if(!stopped)retry=setTimeout(announce,2000);});};
    announce();
    scope.effect(()=>()=>{stopped=true;clearTimeout(retry);finish();sources();writer();});
  });
  ctx.on('agent/pre-step', async ({agent}, next) => {
    if(!/^acceptcat-[A-Za-z0-9_-]{1,128}$/.test(agent.session.id))return next();
    contexts.delete(agent.session.id);
    await feedback.get(agent.session.id);
    scopes.delete(agent.session.id);
    const value=await call('task-context',{sessionId:agent.session.id});
    if(managedJob(agent.session.id)){
      if(!value.workbenchFormat) throw Error('本轮助理工作没有服务端授权。');
      scopes.set(agent.session.id,value.workbenchFormat);
      if(!managedMask.has(agent) && agent.ctx?.tools?.restrict){
        agent.ctx.tools.restrict({allow:[sourcesTool,writingTool]});
        agent.ctx.tools.presentAs?.('native');
        managedMask.add(agent);
      }
    }
    if(value.content)contexts.set(agent.session.id,value.content);
    return next();
  });
  ctx.on('session/event',(session,event)=>{
    if(!/^acceptcat-[A-Za-z0-9_-]{1,128}$/.test(session.id))return;
    if(managedJob(session.id)){
      if(event.type==='turn/end')scopes.delete(session.id);
      return;
    }
    if(event.type!=='user/message'||!['user','user-rpc'].includes(event.data?.source?.kind))return;
    const text=(event.data.content||[]).filter(p=>p.type==='text').map(p=>p.text).join('\n');
    if(text.length>2000||!/^(?:以后|请记住|记住|纠正|更正|我(?:更)?希望)/u.test(text.trim()))return;
    const pending=(feedback.get(session.id)||Promise.resolve()).then(()=>call('task-feedback',{sessionId:session.id,seq:event.seq,messageId:event.data.id,text}))
      .catch(()=>{ctx.logger.warn('DeepChat 习惯反馈暂不可用；本次要求仍在原会话。');});
    feedback.set(session.id,pending);
    void pending.finally(()=>{if(feedback.get(session.id)===pending)feedback.delete(session.id);});
  });
  ctx.effect(()=>()=>{contexts.clear();scopes.clear();});
}
`;

export function buildNativeTaskContextClient(brand: string) {
  return String.raw`
window.__ModuleLoader__.load({id:'acceptcat-task-context',factory:(loadDshModule)=>{
const inject=['sessions','uiWorkspace','layout'${brand ? ",'slots','locale'" : ''}];
function apply(ctx){
  ${brand}
  ctx.effect(()=>{
    const info=ctx.layout?.panelInfo;
    const bridge=window.__DSH_WORKBENCH_PANEL__;
    if(!info||!bridge)return;
    let reported;
    const report=(force=false)=>{
      const id=info.getSnapshot().activePanelId;
      if(!force&&reported?.id===id)return;
      const attempt={id};
      reported=attempt;
      void bridge.report(id).catch(()=>{if(reported===attempt)reported=undefined;});
    };
    const unsubscribe=info.subscribe(()=>report());
    const request=()=>report(true);
    window.addEventListener('dsh-workbench-panel-request',request);
    request();
    return ()=>{unsubscribe();window.removeEventListener('dsh-workbench-panel-request',request);};
  },'DeepChat workbench panel');
  const pending=new Set();
  const open=async(event)=>{
    const {sessionId,nonce}=event.detail||{};
    if(typeof sessionId!=='string'||!/^acceptcat-[A-Za-z0-9_-]{1,128}$/.test(sessionId)||pending.has(nonce))return;
    pending.add(nonce);
    let error='';
    try{
      for(let attempt=0;attempt<80;attempt++){
        await ctx.sessions.refresh();
        if(ctx.sessions.list.getSnapshot().byId[sessionId])break;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      ctx.uiWorkspace.openSession(sessionId);
      await new Promise(resolve=>queueMicrotask(resolve));
      if(!(ctx.sessions.list.getSnapshot().byId[sessionId]?.retainedBy?.mainView>0))throw Error('未选中对应任务会话。');
    }catch(e){error=e.message||'任务会话无法打开。';}
    pending.delete(nonce);
    window.dispatchEvent(new CustomEvent('acceptcat-task-opened',{detail:{sessionId,nonce,error}}));
  };
  ctx.effect(()=>{window.addEventListener('acceptcat-open-task',open);return()=>window.removeEventListener('acceptcat-open-task',open);});
  window.dispatchEvent(new CustomEvent('acceptcat-task-client-ready'));
}
return {inject,apply};
}});
`;
}
