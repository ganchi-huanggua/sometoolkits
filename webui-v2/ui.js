'use strict';
const $=id=>document.getElementById(id);
const key=location.hash.slice(1);
let info, threads=[], archived=false, threadId=null, selected=null, job=null, cursor=0;
let busy=false, loading=false, uploads=[], records=[], nodes=new Map(), requests=new Map(), pendingUploads=0;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const md=markdownit({html:false,linkify:true}).disable('image');
md.renderer.rules.link_open=(tokens,i,options,env,self)=>{
  tokens[i].attrSet('target','_blank');tokens[i].attrSet('rel','noopener noreferrer');return self.renderToken(tokens,i,options);
};
function mathHtml(source,display){
  const math=katex.renderToString(source,{displayMode:display,throwOnError:false,trust:false,maxSize:20,maxExpand:1000});
  return '<'+(display?'div':'span')+' class="math-'+(display?'block':'inline')+'">'+math+'<button class="copy" data-copy="'+esc(source)+'" title="Copy LaTeX source">'+(display?'Copy LaTeX':'⧉')+'</button></'+(display?'div':'span')+'>';
}
md.inline.ruler.before('escape','formula',(state,silent)=>{
  const i=state.pos,s=state.src;
  let open,close;
  if(s.startsWith('\\(',i)){open='\\(';close='\\)';}
  else if(s.startsWith('\\[',i)){open='\\[';close='\\]';}
  else if(s.startsWith('$$',i)){open='$$';close='$$';}
  else if(s[i]==='$'&&!/\s/.test(s[i+1]||' ')){open='$';close='$';}
  else return false;
  let j=i+open.length;
  while((j=s.indexOf(close,j))>=0 && close==='$' && (s[j-1]==='\\'||/\s/.test(s[j-1])||/\d/.test(s[j+1]||'')))j++;
  if(j<0||j===i+open.length||j+close.length>state.posMax)return false;
  if(!silent){const t=state.push('formula','',0);t.content=s.slice(i+open.length,j);t.display=open==='$$'||open==='\\[';}
  state.pos=j+close.length;return true;
});
md.block.ruler.before('fence','formula_block',(s,start,end,silent)=>{
  const line=s.src.slice(s.bMarks[start]+s.tShift[start],s.eMarks[start]);
  const opener=line.startsWith('$$')?'$$':line.startsWith('\\[')?'\\[':null;
  if(!opener)return false;
  const closer=opener==='$$'?'$$':'\\]';
  let text=line.slice(opener.length),next=start+1;
  let index=text.lastIndexOf(closer);
  if(index<0){
    for(;next<end;next++){
      const l=s.src.slice(s.bMarks[next]+s.tShift[next],s.eMarks[next]);
      if(l.trimEnd().endsWith(closer)){text+='\n'+l;index=text.lastIndexOf(closer);next++;break;}
      text+='\n'+l;
    }
  }
  if(index<0)return false;
  if(silent)return true;
  const tok=s.push('formula_block','',0);tok.block=true;tok.content=text.slice(0,index).trim();s.line=next;return true;
},{alt:['paragraph','reference','blockquote','list']});
md.renderer.rules.formula=(tokens,i)=>mathHtml(tokens[i].content,tokens[i].display);
md.renderer.rules.formula_block=(tokens,i)=>mathHtml(tokens[i].content,true);
md.renderer.rules.fence=(tokens,i)=>{
  const t=tokens[i],lang=t.info.trim().split(/\s+/)[0]||'code';
  return '<div class="code-box"><div class="code-top"><span>'+esc(lang)+'</span><button class="copy" data-copy="'+esc(t.content)+'">Copy code</button></div><pre><code>'+esc(t.content)+'</code></pre></div>';
};
md.renderer.rules.code_block=(tokens,i)=>md.renderer.rules.fence([{content:tokens[i].content,info:''}],0);
async function api(path,data){
  const opts={headers:{'X-Key':key}};
  if(data!==undefined){opts.method='POST';opts.headers['Content-Type']='application/json';opts.body=JSON.stringify(data);}
  const r=await fetch('/api/'+path,opts),v=await r.json();
  if(!r.ok)throw Error(v.error||'HTTP '+r.status);return v;
}
function note(s=''){$('notice').textContent=typeof s==='string'?s:JSON.stringify(s);}
function button(text,fn){const b=document.createElement('button');b.textContent=text;b.onclick=fn;return b;}
function make(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
function scrollBottom(){const n=$('scroll');if(n.scrollHeight-n.scrollTop-n.clientHeight<350||busy)n.scrollTop=n.scrollHeight;}
function addOption(select,text,value){select.add(new Option(text,value));}
function setBusy(v){busy=v;updateControls();}
function updateControls(){
  for(const id of ['new','refresh','cwd','model','effort','mode','projectFilter','addProject','removeProject','activeTab','archiveTab'])$(id).disabled=busy||loading;
  for(const id of ['rename','archive','delete'])$(id).disabled=busy||loading||!selected;
  $('send').disabled=busy||loading||pendingUploads>0||!info?.models.length||Boolean(selected?.archived);
  $('stop').hidden=!busy;$('files').disabled=busy;$('export').disabled=loading;
  $('archive').textContent=selected?.archived?'Restore':'Archive';
}
function projects(){
  const old=$('cwd').value,filter=$('projectFilter').value;
  $('cwd').replaceChildren();$('projectFilter').replaceChildren();
  addOption($('projectFilter'),'All workspaces','');
  for(const p of info.projects){addOption($('cwd'),p,p);addOption($('projectFilter'),p,p);}
  if(old&&Array.from($('cwd').options).some(o=>o.value===old))$('cwd').value=old;
  $('projectFilter').value=filter;
}
function modelOptions(prefer){
  $('model').replaceChildren();
  for(const m of info.models)addOption($('model'),m.displayName||m.model,m.model);
  if(prefer&&info.models.some(m=>m.model===prefer))$('model').value=prefer;
  else if(info.models.some(m=>m.isDefault))$('model').value=info.models.find(m=>m.isDefault).model;
  efforts();
}
function efforts(prefer){
  const model=info.models.find(m=>m.model===$('model').value);
  $('effort').replaceChildren();
  if(!model)return;
  for(const v of model.supportedReasoningEfforts||[])addOption($('effort'),v.reasoningEffort,v.reasoningEffort);
  if(!$('effort').options.length)addOption($('effort'),'Default','');
  const wanted=prefer||model.defaultReasoningEffort;
  if(Array.from($('effort').options).some(o=>o.value===wanted))$('effort').value=wanted;
}
function renderThreads(){
  const search=$('search').value.toLowerCase(),filter=$('projectFilter').value;
  $('sessions').replaceChildren();
  for(const t of threads){
    const title=t.name||t.preview||'Untitled conversation';
    if(filter&&t.cwd!==filter)continue;
    if(!(title+' '+t.cwd+' '+JSON.stringify(t.source)).toLowerCase().includes(search))continue;
    const b=button('',()=>{if(!busy&&!loading)openThread(t);});b.className='session'+(t.id===threadId?' current':'');
    b.append(make('strong','',title),make('small','',((t.cwd||'').split('/').filter(Boolean).pop()||'')+' · '+(t.updatedAt?new Date(t.updatedAt*1000).toLocaleDateString():'')+' · '+(typeof t.source==='string'?t.source:'Codex')));
    b.title=(t.cwd||'')+'\n'+title;$('sessions').append(b);
  }
  if(!$('sessions').children.length)$('sessions').append(make('small','','No matching conversations.'));
}
async function syncThreads(){
  threads=(await api('threads?archived='+archived)).map(t=>({...t,archived}));renderThreads();
}
function clearChat(){records=[];nodes=new Map();requests=new Map();$('chat').replaceChildren();}
function welcome(){
  clearChat();
  const w=make('div','welcome');w.append(make('h2','','A space for your research.'),make('p','','Read papers, test mathematical ideas, and work directly with your project files.'));
  const suggestions=make('div','suggestions');
  for(const t of ['Explain a continual learning paper and derive its objective.','Analyze the routing and LoRA modules in this project.','Review the experimental logs and suggest follow-up ablations.'])suggestions.append(button(t,()=>{$('prompt').value=t;$('prompt').focus();}));
  w.append(suggestions);$('chat').append(w);
}
function newThread(){
  if(busy||loading)return;
  threadId=null;selected=null;uploads=[];drawAttachments();
  $('title').textContent='New conversation';$('subtitle').textContent='Project and model settings apply to the next message.';
  welcome();renderThreads();updateControls();note('');
}
function itemText(item){
  if(item.type==='userMessage')return (item.content||[]).map(v=>v.type==='text'?v.text:v.type==='localImage'?'[Image attachment]':'[Image]').join('\n\n');
  return item.text||'';
}
function addMessage(role,text,id,render=true){
  const n=make('div','message '+role);n.append(make('div','role',role==='user'?'YOU':'CODEX'));
  const content=make('div','content');n.append(content);$('chat').append(n);
  const record={role,text};records.push(record);
  if(id)nodes.set(id,{n,content,record,type:'message'});
  if(role==='assistant'&&render)content.innerHTML=md.render(text);else content.textContent=text;
  return content;
}
function diffView(text){
  const p=make('pre');
  for(const line of String(text||'').split('\n')){
    const d=make('div',line.startsWith('+')&&!line.startsWith('+++')?'plus':line.startsWith('-')&&!line.startsWith('---')?'minus':line.startsWith('@@')?'hunk':'',line||' ');p.append(d);
  }
  return p;
}
function toolItem(item){
  if(item.type==='userMessage'||item.type==='agentMessage'){
    let n=nodes.get(item.id);
    if(!n){addMessage(item.type==='userMessage'?'user':'assistant',itemText(item),item.id);return;}
    n.record.text=itemText(item);
    if(item.type==='userMessage')n.content.textContent=n.record.text;else n.content.innerHTML=md.render(n.record.text);
    return;
  }
  if(item.type==='reasoning'&&!item.summary?.length)return;
  let entry=nodes.get(item.id);
  if(!entry){
    const n=make('details','tool'),s=make('summary'),body=make('div');
    n.append(s,body);$('chat').append(n);entry={n,s,body,type:'tool',record:{role:'tool',text:''}};nodes.set(item.id,entry);records.push(entry.record);
  }
  const title=item.type==='commandExecution'?(item.command||'Shell command'):item.type==='fileChange'?'File changes':item.type==='mcpToolCall'?item.server+' / '+item.tool:item.type==='reasoning'?'Reasoning summary':item.type;
  entry.s.textContent=title+' · '+(item.status||'');
  entry.body.replaceChildren();let text='';
  if(item.type==='fileChange'){
    entry.n.classList.add('diff');
    for(const change of item.changes||[]){entry.body.append(make('strong','',change.path),diffView(change.diff));text+=change.path+'\n'+(change.diff||'')+'\n';}
  }else{
    if(item.type==='commandExecution')text=[item.cwd?'Directory: '+item.cwd:'',item.command,item.aggregatedOutput??'',item.exitCode!==undefined&&item.exitCode!==null?'Exit code: '+item.exitCode:''].filter(Boolean).join('\n');
    else if(item.type==='reasoning')text=item.summary.join('\n');
    else{const safe={...item};delete safe.content;text=JSON.stringify(safe,null,2);}
    entry.body.append(make('pre','',text));
  }
  entry.record.text=title+'\n'+text;
}
async function openThread(t){
  loading=true;updateControls();note('Loading conversation…');
  try{
    const h=await api('history?id='+encodeURIComponent(t.id));
    clearChat();threadId=t.id;selected={...t,...h.thread,archived:t.archived};
    $('title').textContent=selected.name||selected.preview||'Untitled conversation';
    $('subtitle').textContent=selected.cwd||'';
    if(selected.cwd&&!Array.from($('cwd').options).some(o=>o.value===selected.cwd))addOption($('cwd'),selected.cwd,selected.cwd);
    if(selected.cwd)$('cwd').value=selected.cwd;
    uploads=[];drawAttachments();
    for(const turn of h.turns)for(const item of turn.items||[])toolItem(item);
    renderThreads();note(selected.archived?'Restore this conversation before continuing.':'');scrollBottom();
  }catch(e){note(e.message);}finally{loading=false;updateControls();}
}
function drawAttachments(){
  $('attachments').replaceChildren();
  for(const a of uploads){const n=make('span','chip',a.name+(a.characters?' · '+a.characters.toLocaleString()+' chars':''));n.append(button('×',()=>{uploads=uploads.filter(x=>x.id!==a.id);drawAttachments();}));$('attachments').append(n);}
}
function fileData(file){return new Promise((ok,fail)=>{const reader=new FileReader();reader.onload=()=>ok(String(reader.result).split(',')[1]);reader.onerror=fail;reader.readAsDataURL(file);});}
$('files').onchange=async()=>{
  const files=Array.from($('files').files);$('files').value='';
  for(const file of files){
    pendingUploads++;updateControls();$('attachStatus').textContent='Parsing '+file.name+'…';
    try{if(file.size>20*1024*1024)throw Error('File exceeds 20 MiB');uploads.push(await api('upload',{name:file.name,data:await fileData(file)}));drawAttachments();}
    catch(e){note(file.name+': '+e.message);}finally{pendingUploads--;updateControls();}
  }$('attachStatus').textContent='';
};
function approval(p){
  if(requests.has(p.token))return;
  const req=p.request,n=make('div','approval'),detail=req.params||{};
  n.append(make('strong','',req.method.includes('commandExecution')?'Command approval requested':'File change approval requested'));
  n.append(make('p','','Inspect the command, target and requested permissions before approving. This can allow execution outside the current sandbox.'));
  const pending=nodes.get(detail.itemId);if(pending?.record?.text)n.append(make('pre','',pending.record.text));
  n.append(make('pre','',JSON.stringify(detail,null,2)));
  const options=detail.availableDecisions||['accept','decline','cancel'];
  for(const [decision,label] of [['accept','Allow once'],['decline','Deny'],['cancel','Cancel']]){
    if(!options.includes(decision))continue;
    n.append(button(label,async()=>{
      try{await api('approval',{token:p.token,decision});for(const b of n.querySelectorAll('button'))b.disabled=true;n.append(make('small','','Decision: '+label));}catch(e){note(e.message);}
    }));
  }
  requests.set(p.token,n);$('chat').append(n);scrollBottom();
}
function handleEvent(event){
  const m=event.method,p=event.params||{};
  if(m==='ui/thread'){threadId=p.threadId;return;}
  if(m==='ui/approval'){approval(p);return;}
  if(m==='ui/approvalResolved'){const n=requests.get(p.token);if(n){for(const b of n.querySelectorAll('button'))b.disabled=true;}return;}
  if(m==='item/started'||m==='item/completed'){
    if(p.item?.type==='userMessage'&&nodes.has('pending-user')&&!nodes.has(p.item.id)){
      nodes.set(p.item.id,nodes.get('pending-user'));nodes.delete('pending-user');
      // Keep the short composed text until history is explicitly opened.
      return;
    }
    if(p.item?.type==='userMessage'&&nodes.has(p.item.id))return;
    if(p.item)toolItem(p.item);return;
  }
  if(m==='item/agentMessage/delta'){
    if(!nodes.has(p.itemId))addMessage('assistant','',p.itemId,false);
    const entry=nodes.get(p.itemId);entry.record.text+=p.delta||'';
    entry.content.textContent=entry.record.text;return;
  }
  if(m==='item/commandExecution/outputDelta'){
    const n=nodes.get(p.itemId);if(n?.body){let pre=n.body.querySelector('pre');if(!pre){pre=make('pre');n.body.append(pre);}pre.textContent+=p.delta||'';}return;
  }
  if(m==='turn/diff/updated'){
    const id='diff-'+p.turnId;let n=nodes.get(id);
    if(!n){const d=make('details','tool diff'),s=make('summary','','Combined turn diff'),body=make('div');d.append(s,body);$('chat').append(d);n={body};nodes.set(id,n);}
    n.body.replaceChildren(diffView(p.diff));return;
  }
  if(m==='error')note(p.error?.message||JSON.stringify(p));
}
async function poll(){
  if(!job)return;
  try{
    const state=await api('poll?job='+encodeURIComponent(job)+'&cursor='+cursor);
    for(const event of state.events)handleEvent(event);cursor=state.cursor;
    threadId=state.job.threadId||threadId;scrollBottom();
    if(state.job.done){
      job=null;setBusy(false);
      for(const v of nodes.values())if(v.type==='message'&&v.record.role==='assistant')v.content.innerHTML=md.render(v.record.text);
      for(const n of requests.values())for(const b of n.querySelectorAll('button'))b.disabled=true;
      note(state.job.error?state.job.error:state.job.status==='interrupted'?'Turn interrupted.':'');
      await syncThreads();
      selected=threads.find(t=>t.id===threadId)||{id:threadId,cwd:$('cwd').value};
      $('title').textContent=selected.name||selected.preview||'Conversation';$('subtitle').textContent=selected.cwd||$('cwd').value;
      renderThreads();updateControls();return;
    }
  }catch(e){note('Connection issue: '+e.message+' — retrying.');}
  setTimeout(poll,450);
}
async function send(){
  const text=$('prompt').value.trim();if(busy||loading||(!text&&!uploads.length))return;
  setBusy(true);note('Starting turn…');
  try{
    const r=await api('start',{text,attachments:uploads.map(a=>a.id),threadId,cwd:$('cwd').value,model:$('model').value,effort:$('effort').value,mode:$('mode').value});
    $('chat').querySelector('.welcome')?.remove();
    const display=[text,...uploads.map(a=>'[Attachment: '+a.name+']')].filter(Boolean).join('\n');
    addMessage('user',display,'pending-user');$('prompt').value='';uploads=[];drawAttachments();
    job=r.jobId;cursor=0;note('Running…');poll();
  }catch(e){setBusy(false);note(e.message);}
}
$('send').onclick=send;$('prompt').onkeydown=e=>{if(e.key==='Enter'&&e.ctrlKey){e.preventDefault();send();}};
$('stop').onclick=async()=>{try{await api('interrupt',{});note('Interrupt requested…');}catch(e){note(e.message);}};
$('new').onclick=newThread;$('menu').onclick=()=>document.body.classList.toggle('hide-sidebar');
$('model').onchange=()=>efforts();$('search').oninput=renderThreads;$('projectFilter').onchange=renderThreads;
$('refresh').onclick=()=>syncThreads().catch(e=>note(e.message));
async function tab(v){archived=v;$('activeTab').classList.toggle('selected',!v);$('archiveTab').classList.toggle('selected',v);await syncThreads();}
$('activeTab').onclick=()=>tab(false).catch(e=>note(e.message));$('archiveTab').onclick=()=>tab(true).catch(e=>note(e.message));
$('addProject').onclick=async()=>{const path=prompt('Absolute server project directory (inside '+info.root+')',info.root+'/');if(!path)return;try{info.projects=await api('project',{path});projects();$('cwd').value=path;note('Workspace added.');}catch(e){note(e.message);}};
$('removeProject').onclick=async()=>{const path=$('projectFilter').value||$('cwd').value;if(!path||path===info.root){note('Select an added workspace to remove its bookmark.');return;}if(!confirm('Remove workspace bookmark? Project files and conversations will be preserved.'))return;try{info.projects=await api('project',{path,remove:true});projects();renderThreads();note('Workspace bookmark removed.');}catch(e){note(e.message);}};
$('cwd').onchange=()=>{if(selected)note('Working directory will change on the next turn. New conversation is recommended for a different project.');};
$('mode').onchange=()=>{if($('mode').value==='workspace-write')note('Workspace write permits sandboxed commands and edits without per-command approval. Escalation requests still need your decision.');};
async function mutate(action,extra){try{await api(action,{id:threadId,...extra});if(action==='rename'){selected.name=extra.name;$('title').textContent=extra.name;}else newThread();await syncThreads();}catch(e){note(e.message);}}
$('rename').onclick=()=>{const name=prompt('Conversation title',selected?.name||selected?.preview||'');if(name?.trim())mutate('rename',{name:name.trim()});};
$('archive').onclick=()=>mutate(selected?.archived?'unarchive':'archive',{});
$('delete').onclick=()=>{if(confirm('Permanently delete this conversation and its spawned descendants? This cannot be undone.'))mutate('delete',{confirm:'DELETE'});};
$('export').onclick=()=>{
  const text='# '+$('title').textContent+'\n\n'+records.map(r=>'## '+(r.role==='user'?'User':r.role==='assistant'?'Codex':'Tool')+'\n\n'+(r.role==='tool'?'\x60\x60\x60text\n'+r.text.replace(/\x60\x60\x60/g,'\x60\x60\x60\x60')+'\n\x60\x60\x60':r.text)).join('\n\n');
  const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));const a=make('a');a.href=url;a.download='codex-'+(threadId||'conversation')+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-copy]');if(!b)return;
  try{await navigator.clipboard.writeText(b.dataset.copy);const old=b.textContent;b.textContent='Copied';setTimeout(()=>b.textContent=old,1200);}catch(err){note('Clipboard unavailable: '+err.message);}
});
(async()=>{
  try{
    info=await api('info');$('connection').textContent='● Connected';$('root').textContent=info.root;
    projects();modelOptions();welcome();updateControls();
    if(!info.pdf)note('PDF parsing unavailable: install poppler-utils on the server.');
    if(info.activeJob){clearChat();job=info.activeJob;cursor=0;setBusy(true);poll();}
    await syncThreads();
  }catch(e){$('connection').textContent='Disconnected';note(e.message);}
})();
