/** Pinned Harness sidebar adapter. The native collapsible Workspace row owns
 * the date. Its session presentation is assembled from the real child
 * Workspaces so their execution directories remain independent. */
export const assistantDailySidebar = String.raw`
  if(window.__DSH_ASSISTANT_DAYS__&&ctx.workspaces?.list&&ctx.sessions?.list)ctx.effect(() => {
    const bridge=window.__DSH_ASSISTANT_DAYS__;
    const workspaces=ctx.workspaces?.list, sessions=ctx.sessions?.list;
    const style=document.createElement('style');
    style.textContent=[
      '.deepchat-daily-native-task { display: none !important; }',
      '.deepchat-daily-date > [class$="_rowActions"] { display: none !important; }',
      '.deepchat-daily-record-button, .deepchat-daily-session { color:inherit; font:inherit; cursor:pointer; }',
      '.deepchat-daily-record-button { background:none; border:0; font-size:11px; padding:4px; white-space:nowrap; opacity:.8; }',
      '.deepchat-daily-session { display:block; width:100%; padding:6px 8px 6px 32px; text-align:left; border:0; border-radius:6px; background:transparent; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }',
      '.deepchat-daily-session:hover, .deepchat-daily-session[aria-selected="true"] { background:var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 10%, transparent)); }',
      '.deepchat-daily-dialog { width:min(540px, 90vw); max-height:82vh; padding:18px; border:1px solid currentColor; border-radius:10px; background:Canvas; color:CanvasText; overflow:auto; overflow-wrap:anywhere; }',
      '.deepchat-daily-dialog header { display:flex; align-items:center; justify-content:space-between; gap:12px; }',
      '.deepchat-daily-dialog h2, .deepchat-daily-dialog h3 { margin:0 0 .35em; }',
      '.deepchat-daily-dialog section { padding-top:12px; margin-top:12px; border-top:1px solid color-mix(in srgb, currentColor 20%, transparent); }',
      '.deepchat-daily-dialog ul { padding-inline-start:22px; margin:6px 0; }',
      '.deepchat-daily-dialog p { white-space:pre-wrap; }',
    ].join('\n');
    document.head.appendChild(style);
    let root, disposed=false, scheduled=false, modeInitialized=false, latestDateWorkspace, dialog;
    const dates=new Map(), hidden=new Set();
    const normalize=value=>{
      const normalized=value.replaceAll('\\','/').replace(/\/+$/,'');
      return /^[a-z]:/i.test(normalized)?normalized.toLowerCase():normalized;
    };
    const text=(tag,value)=>{
      const node=document.createElement(tag);
      node.textContent=value;
      return node;
    };
    const openSession=id=>{
      if(sessions.getSnapshot().byId[id])ctx.uiWorkspace.openSession(id);
    };
    function showRecord(date){
      if(dialog?.open)return;
      const element=dialog=document.createElement('dialog');
      element.className='deepchat-daily-dialog';
      element.setAttribute('aria-label',date+' 当日记录');
      const header=document.createElement('header');
      const close=text('button','关闭');
      close.type='button';
      close.addEventListener('click',()=>element.close());
      header.append(text('h2',date+' 当日记录'),close);
      const body=document.createElement('div');
      body.setAttribute('aria-live','polite');
      body.textContent='正在读取当日记录…';
      element.append(header,body);
      element.addEventListener('close',()=>{element.remove();if(dialog===element)dialog=undefined;},{once:true});
      document.body.appendChild(element);
      element.showModal();
      void bridge.record(date).then(({entries,notes})=>{
        if(!element.open||disposed)return;
        body.replaceChildren();
        if(!entries.length)body.append(text('p','这一天暂无可查看的委托记录。'));
        for(const entry of entries){
          const section=document.createElement('section');
          section.append(text('h3',entry.title));
          if(entry.request)section.append(text('p','委托要求：'+entry.request));
          for(const session of entry.sessions){
            const item=text('button',session.title);
            item.type='button';
            item.title='在工作台打开会话';
            item.disabled=!sessions.getSnapshot().byId[session.sessionId];
            item.addEventListener('click',()=>{element.close();openSession(session.sessionId);});
            section.append(item);
          }
          if(entry.deliveries.length){
            section.append(text('p','已提交'));
            const files=document.createElement('ul');
            for(const delivery of entry.deliveries){
              const item=text('li',delivery.filenames.length?delivery.filenames.join('、'):'文字成果');
              if(delivery.summary)item.append(text('p',delivery.summary));
              if(delivery.sessionReply&&delivery.sessionReply!==delivery.summary)
                item.append(text('p','执行会话的回复：'+delivery.sessionReply));
              files.append(item);
            }
            section.append(files);
          }
          body.append(section);
        }
        if(notes){
          const section=document.createElement('section');
          section.append(text('h3','补记'),text('p',notes));
          body.append(section);
        }
      }).catch(()=>{
        if(element.open&&!disposed)body.textContent='暂时无法读取当日记录，请关闭后重试。';
      });
    }
    function removeDate(state){
      state.row.classList.remove('deepchat-daily-date');
      state.record.remove();
      state.group.remove();
    }
    const rowFor=id=>document.querySelector('[data-row-key="'+CSS.escape('workspace:'+id)+'"]');
    function update(){
      scheduled=false;
      if(disposed||!root)return;
      const list=workspaces.getSnapshot(), groups=new Map();
      for(const workspace of list.items){
        const location=normalize(workspace.path);
        if(!location.startsWith(root+'/'))continue;
        const [date,task,...rest]=location.slice(root.length+1).split('/');
        if(!/^\d{8}$/.test(date)||rest.length||task&&!/^task-[a-z0-9_-]{1,128}$/i.test(task))continue;
        const group=groups.get(date)||{children:[]};
        if(task)group.children.push(workspace);
        else group.workspace=workspace;
        groups.set(date,group);
      }
      const newest=[...groups.entries()].sort(([left],[right])=>right.localeCompare(left))
        .find(([,group])=>group.workspace)?.[1]?.workspace.workspaceId;
      if(newest&&newest!==latestDateWorkspace){
        const view=ctx.slots.entriesOfSlot?.('sidebar.workspaces')?.[0]?.store?.create?.();
        const snapshot=view?.getSnapshot?.()??view?.state?.getSnapshot?.();
        if(snapshot){
          if(!modeInitialized&&snapshot.groupBy==='flat')view.actions.setGroupBy('workspace');
          modeInitialized=true;
          latestDateWorkspace=newest;
          if(!Object.hasOwn(snapshot.groupExpansion??{},newest))view.actions.setGroupExpanded(newest,true);
        }
      }
      const snapshot=sessions.getSnapshot(), archived=new Set(list.archivedSessionIds);
      const activeDates=new Set(), activeTaskRows=new Set();
      for(const [date, {workspace,children}] of groups){
        const row=workspace&&rowFor(workspace.workspaceId);
        if(!row)continue;
        activeDates.add(date);
        let state=dates.get(date);
        if(state?.row!==row){
          if(state)removeDate(state);
          row.classList.add('deepchat-daily-date');
          const record=text('button','当日记录');
          record.type='button';
          record.className='deepchat-daily-record-button';
          record.setAttribute('aria-label',date+' 当日记录');
          record.addEventListener('click',event=>{event.stopPropagation();showRecord(date);});
          const group=document.createElement('div');
          group.setAttribute('role','group');
          state={row,record,group};
          dates.set(date,state);
        }
        if(state.record.parentElement!==row)row.append(state.record);
        if(state.group.previousElementSibling!==row)row.after(state.group);
        for(const task of children){
          const native=rowFor(task.workspaceId);
          if(native?.parentElement)activeTaskRows.add(native.parentElement);
        }
        const expanded=row.getAttribute('aria-expanded')==='true';
        state.group.hidden=!expanded;
        const ownSessions=children.flatMap(task=>task.sessionIds
          .filter(id=>snapshot.byId[id]&&!archived.has(id)).map(id=>{
            const session=snapshot.byId[id];
            const candidate=session.title??session.projections?.values?.title;
            const title=candidate&&candidate!==id?candidate:task.title.replace(/ · [a-f0-9]{10}$/,'');
            return {id,title,active:(session.retainedBy?.mainView??0)>0};
          }));
        const signature=JSON.stringify(ownSessions);
        if(state.signature===signature)continue;
        state.signature=signature;
        state.group.replaceChildren(...ownSessions.map(({id,title,active})=>{
          const item=text('button',title);
          item.type='button';
          item.className='deepchat-daily-session';
          item.title=title;
          item.setAttribute('role','treeitem');
          item.setAttribute('aria-selected',String(active));
          item.addEventListener('click',()=>openSession(id));
          return item;
        }));
      }
      for(const [date,state] of dates)if(!activeDates.has(date)){removeDate(state);dates.delete(date);}
      for(const row of hidden)if(!activeTaskRows.has(row)){row.classList.remove('deepchat-daily-native-task');hidden.delete(row);}
      for(const row of activeTaskRows)if(!hidden.has(row)){row.classList.add('deepchat-daily-native-task');hidden.add(row);}
    }
    function schedule(){
      if(!scheduled){scheduled=true;queueMicrotask(update);}
    }
    const observer=new MutationObserver(schedule);
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-expanded']});
    const offWorkspaces=workspaces.subscribe(schedule), offSessions=sessions.subscribe(schedule);
    const requestRoot=()=>{
      if(root||disposed)return;
      void bridge.root().then(value=>{if(!disposed&&typeof value==='string'){root=normalize(value);schedule();}}).catch(()=>{});
    };
    requestRoot();
    window.addEventListener('dsh-workbench-panel-request',requestRoot);
    return ()=>{
      disposed=true;
      observer.disconnect();
      offWorkspaces();
      offSessions();
      window.removeEventListener('dsh-workbench-panel-request',requestRoot);
      for(const state of dates.values())removeDate(state);
      for(const row of hidden)row.classList.remove('deepchat-daily-native-task');
      dialog?.remove();
      style.remove();
    };
  },'DeepChat assistant dates');
`;
