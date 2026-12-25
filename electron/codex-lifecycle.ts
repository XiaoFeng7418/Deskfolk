import {open, readdir, stat} from 'node:fs/promises';
import {join, basename, dirname} from 'node:path';
import type {CompletionOutcome,PetEvent} from '../shared/types';
import {CodexProjectCatalog} from './codex-projects.ts';
import {CodexTurnSignals, type CodexSignals} from './codex-signals.ts';

const QUOTA_ERRORS = new Set(['usage_limit_exceeded', 'session_budget_exceeded', 'api_key_spend_limit_exceeded',
  'project_spend_limit_exceeded', 'organization_spend_limit_exceeded', 'gateway_spend_limit_exceeded']);
const START = /"(?:task|turn)_started"/;

/** Only structural lifecycle records are consumed; message/tool bodies are ignored. */
export function lifecycleEvent(record:any, sessionId:string, cwd?:string, subagent=false):PetEvent|null {
  const p=record?.payload;
  if(record?.type!=='event_msg' || typeof p?.turn_id!=='string' || !p.turn_id)return null;
  const start=p.type==='task_started'||p.type==='turn_started';
  if(!start&&p.type!=='task_complete'&&p.type!=='turn_complete'&&p.type!=='turn_aborted')return null;
  if(!Number.isFinite(Date.parse(record.timestamp)))return null;
  // Desktop logs attach terminal errors to task_complete itself. A Stop hook
  // does not have this evidence and must never imply the same successful result.
  const quota=QUOTA_ERRORS.has(p.error?.codex_error_info)||p.type==='turn_aborted'&&p.reason==='budget_limited';
  const outcome:CompletionOutcome|undefined=start?undefined:quota?'quota_exhausted':
    p.type==='turn_aborted'?'interrupted':p.error?'failed':'success';
  const type=start?'work_started':outcome==='success'?'turn_ended':'interrupted';
  return {id:`log:${sessionId}:${p.turn_id}:${p.type}`,source:'codex-log',type,
    sessionId,turnId:p.turn_id,projectPath:cwd,project:cwd?basename(cwd):undefined,
    isSubagent:subagent,outcome,createdAt:record.timestamp,read:false};
}

interface InputCall {
  turnId:string;
  asynchronous:boolean;
  accepted:boolean;
  remaining:Set<number>;
}
interface ObservedSession {
  candidates?:string[];
  file?:string;offset:number;pending?:Buffer;skipPartial?:boolean;cwd?:string;projectId?:string;subagent?:boolean;turnId?:string;
  startedAt?:string;
  terminal?:boolean;outcome?:CompletionOutcome;
  inputSyncSignature?:string;inputSyncSequence?:number;
  replayUntil:number;projectSyncPending?:boolean;
  inputs:Map<string,InputCall>;
  seenInputs:Set<string>;
  signals?:CodexTurnSignals;
  search?:{end:number;size:number};
}

export interface CodexMonitorHealth {
  state:'starting'|'watching'|'unavailable';lastPollAt:string|null;lastEventAt:string|null;
  observedSessions:number;discoveryPending:number;
}

export class CodexLifecycleObserver {
  private sessions=new Map<string,ObservedSession>();
  private files:string[]=[];private refreshed=0;private timer?:ReturnType<typeof setInterval>;private busy=false;
  private seenFiles=new Map<string,{size:number;mtime:number}>();
  private metadataCache=new Map<string,any>();
  private discoveryQueue:string[]=[];
  private root:string;private emit:(event:PetEvent)=>void;
  private projects:CodexProjectCatalog;
  private observingSince=Date.now();
  private onSignalsChanged?:()=>void;
  private lastSignals=JSON.stringify(CodexTurnSignals.summarize([]));
  private health:CodexMonitorHealth={state:'starting',lastPollAt:null,lastEventAt:null,observedSessions:0,discoveryPending:0};
  constructor(root:string,emit:(event:PetEvent)=>void,onSignalsChanged?:()=>void){
    this.root=root;this.emit=emit;this.projects=new CodexProjectCatalog(dirname(root));this.onSignalsChanged=onSignalsChanged;
  }
  track(id?:string){if(id&&/^[a-z0-9-]{20,80}$/i.test(id)&&!this.sessions.has(id))this.sessions.set(id,{offset:0,replayUntil:0,inputs:new Map(),seenInputs:new Set()});}
  getSignals():CodexSignals{
    // A partial replay can contain a start whose terminal is in the next chunk.
    return CodexTurnSignals.summarize(Array.from(this.sessions.values(),s=>s.offset>=s.replayUntil?s.signals:undefined));
  }
  start(){this.timer=setInterval(()=>void this.poll(),750);void this.poll();}
  stop(){clearInterval(this.timer);}
  getHealth():CodexMonitorHealth{return {...this.health,observedSessions:[...this.sessions.values()].filter(x=>!!x.file).length,discoveryPending:this.discoveryQueue.length};}
  getProjectName(id:string):string|undefined{return this.projects.projectName(id);}
  private notify(event:PetEvent){this.health.lastEventAt=new Date().toISOString();this.emit(event);}
  private async catalog(dir:string,depth=0):Promise<string[]>{
    if(depth>4)return [];const out:string[]=[];
    for(const x of await readdir(dir,{withFileTypes:true}).catch(error=>{if(depth===0)throw error;return []})){
      const p=join(dir,x.name);if(x.isDirectory())out.push(...await this.catalog(p,depth+1));
      else if(x.name.endsWith('.jsonl'))out.push(p);
    }return out;
  }
  private async metadata(file:string):Promise<any>{
    if(this.metadataCache.has(file))return this.metadataCache.get(file);
    // Desktop session_meta embeds instructions; the observed header is ~20 KB.
    // A fixed 16 KB read silently discarded otherwise valid lifecycle logs.
    const f=await open(file,'r'),parts:Buffer[]=[];let offset=0;
    try{
      while(offset<16*1024*1024){
        const chunk=Buffer.alloc(64*1024),n=(await f.read(chunk,0,chunk.length,offset)).bytesRead;
        if(!n)return undefined;
        const end=chunk.subarray(0,n).indexOf(10);
        parts.push(chunk.subarray(0,end<0?n:end));offset+=n;
        if(end>=0){
          const record=JSON.parse(Buffer.concat(parts).toString('utf8'));
          if(record.type!=='session_meta')return undefined;
          // Cache identity only. Instructions and other header content are not
          // needed for observing lifecycle transitions and can be very large.
          const p=record.payload;
          const child=p?.source?.subagent||p?.source==='subagent'||p?.thread_source==='subagent';
          const metadata={id:p?.id,cwd:p?.cwd,source:child?{subagent:{}}:undefined};
          this.metadataCache.set(file,metadata);return metadata;
        }
      }
      return undefined;
    }catch{return undefined;}finally{await f.close();}
  }
  private async discover(){
    const entries=await Promise.all(this.files.map(async file=>{
      const value=await stat(file).catch(()=>undefined);
      return value?{file,size:value.size,mtime:value.mtimeMs}:undefined;
    }));
    const latest=entries.filter((x):x is NonNullable<typeof x>=>!!x).sort((a,b)=>b.mtime-a.mtime);
    // A still-running main chat can be older than many child-agent logs. Queue
    // every startup candidate and inspect only eight headers per poll; mtime
    // schedules discovery, never decides whether a task is working.
    const candidates=this.seenFiles.size===0?latest:latest.filter(x=>{
      const prior=this.seenFiles.get(x.file);return !prior||prior.size!==x.size||prior.mtime!==x.mtime;
    });
    this.seenFiles=new Map(latest.map(x=>[x.file,{size:x.size,mtime:x.mtime}]));
    const present=new Set(latest.map(x=>x.file));
    for(const file of this.metadataCache.keys())if(!present.has(file))this.metadataCache.delete(file);
    // Preserve unfinished work ahead of newly changed logs. Prepending fresh
    // child logs at every refresh could otherwise starve an older main chat.
    this.discoveryQueue=[...new Set([...this.discoveryQueue,...candidates.map(x=>x.file)])].filter(file=>present.has(file));
    for(const file of this.discoveryQueue.splice(0,8)){
      const meta=await this.metadata(file).catch(()=>undefined);
      if(typeof meta?.source==='object'&&meta.source?.subagent)continue;
      this.track(meta?.id);
    }
  }
  private async initialOffset(file:string,end:number):Promise<{offset?:number;end:number}>{
    // A long tool/message body may fill the tail after task_started. Search
    // backward for actual lifecycle evidence rather than guessing from age.
    const width=4*1024*1024,f=await open(file,'r');let read=0;
    try{while(end>0&&read<8*1024*1024){
      const start=Math.max(0,end-width),buffer=Buffer.alloc(end-start);
      const n=(await f.read(buffer,0,buffer.length,start)).bytesRead;read+=n;
      const lines=buffer.subarray(0,n).toString('utf8').split('\n');if(start)lines.shift();
      // Replay from the latest actual start so request call IDs can be paired
      // with native replies, including when the pet starts during that turn.
      if(lines.some(line=>{if(!line.includes('"event_msg"')||!START.test(line))return false;try{return lifecycleEvent(JSON.parse(line),'scan')?.type==='work_started'}catch{return false}}))return {offset:start,end:0};
      if(start===0)return {offset:0,end:0};end=start+Math.min(16384,width/2);
    }return end?{end}:{offset:0,end:0};}finally{await f.close();}
  }
  private inputEvent(record:any,id:string,s:ObservedSession,type:'needs_input'|'input_resolved',callId:string,turnId:string,replayed:boolean):PetEvent {
    return {id:`log:${id}:${turnId}:${type}:${callId}`,source:'codex-log',type,
      sessionId:id,turnId,projectPath:s.cwd,projectId:s.projectId,project:s.cwd?basename(s.cwd):undefined,
      isSubagent:s.subagent,nativeQuestion:type==='needs_input',nativeCallId:callId,replayed,createdAt:record.timestamp,read:false};
  }
  private syncProject(id:string,s:ObservedSession){
    if(!s.turnId)return;
    this.notify({id:`log:${id}:${s.turnId}:project:${Date.now()}`,source:'codex-log',type:'work_progress',
      sessionId:id,turnId:s.turnId,projectPath:s.cwd,projectId:s.projectId,project:s.cwd?basename(s.cwd):undefined,
      isSubagent:s.subagent,createdAt:new Date().toISOString(),read:false});
    s.projectSyncPending=false;
  }
  private async syncInputs(id:string,s:ObservedSession){
    // Until the backward search and bounded forward reads reach the actual
    // end, an empty or partly replayed ledger cannot invalidate stored calls.
    if(s.search||!s.file||!s.turnId)return;
    const pending=[...s.inputs].filter(([,input])=>input.turnId===s.turnId&&input.accepted&&input.remaining.size)
      .map(([callId])=>callId).sort();
    const terminal=s.terminal===true;
    const signature=JSON.stringify([s.turnId,pending,terminal,s.outcome,s.cwd,s.projectId,s.subagent]);
    if(signature===s.inputSyncSignature||(await stat(s.file)).size!==s.offset)return;
    s.inputSyncSignature=signature;s.inputSyncSequence=(s.inputSyncSequence??0)+1;
    // This is internal state reconciliation, including successful terminal
    // turns that still have unanswered questions. It never presents a notice.
    this.notify({id:`log:${id}:${s.turnId}:input_sync:${Date.now()}:${s.inputSyncSequence}`,source:'codex-log',type:'input_sync',
      sessionId:id,turnId:s.turnId,nativePendingInputIds:pending,nativeTurnTerminal:terminal,outcome:s.outcome,
      projectPath:s.cwd,projectId:s.projectId,project:s.cwd?basename(s.cwd):undefined,isSubagent:s.subagent,
      replayed:true,createdAt:new Date().toISOString(),read:false});
  }
  private consume(record:any,id:string,s:ObservedSession,initialRecord:boolean){
    // Age alone never decides whether an appended completion is historical.
    // Only bytes already present during catch-up can carry the replay marker.
    const timestamp=Date.parse(record?.timestamp);
    if(!Number.isFinite(timestamp))return;
    const replayed=initialRecord&&timestamp<this.observingSince;
    const p=record.payload;
    if(record.type==='event_msg'&&p?.thread_id&&p.thread_id!==id)return;
    const lifecycle=lifecycleEvent(record,id,s.cwd,s.subagent);
    if(lifecycle){
      if(lifecycle.type==='work_started'){
        if(s.turnId===lifecycle.turnId||s.startedAt&&timestamp<Date.parse(s.startedAt))return;
        s.inputs.clear();s.seenInputs.clear();s.turnId=lifecycle.turnId;s.startedAt=lifecycle.createdAt;
        s.signals=s.subagent?undefined:new CodexTurnSignals();
        s.terminal=false;s.outcome=undefined;
      }else if(lifecycle.turnId===s.turnId){
        if(s.terminal)return;
        s.terminal=true;s.outcome=lifecycle.outcome;s.signals=undefined;
        if(lifecycle.outcome!=='success')s.inputs.clear();
      }
      this.notify({...lifecycle,projectId:s.projectId,replayed});return;
    }
    if(record?.type==='turn_context'&&record.payload?.turn_id===s.turnId&&typeof record.payload.cwd==='string'&&Number.isFinite(Date.parse(record.timestamp))){
      s.cwd=record.payload.cwd;
      this.notify({id:`log:${id}:${s.turnId}:context:${record.timestamp}`,source:'codex-log',type:'work_progress',
        sessionId:id,turnId:s.turnId,projectPath:s.cwd,projectId:s.projectId,project:basename(record.payload.cwd),isSubagent:s.subagent,replayed,createdAt:record.timestamp,read:false});
      return;
    }
    if(!s.turnId||!p||p.turn_id&&p.turn_id!==s.turnId)return;
    s.signals?.observe(record,replayed);
    const item=record.type==='event_msg'&&p.type==='item_completed'?p.item:undefined;
    // Paginated rollouts include a delivered AgentMessage even when the call
    // was made through a nested tool namespace. Its id is the original call_id.
    // The subsequent function_call_output must not post the same question twice.
    if(item?.type==='AgentMessage'&&item.delivery==='async'&&Array.isArray(item.questions)&&item.questions.length&&
        typeof item.id==='string'&&item.id&&(!s.terminal||s.outcome==='success')){
      const prior=s.inputs.get(item.id);
      if(prior?.accepted||s.seenInputs.has(item.id)&&!prior)return;
      s.seenInputs.add(item.id);
      s.inputs.set(item.id,{turnId:s.turnId,asynchronous:true,accepted:true,remaining:new Set<number>(item.questions.keys())});
      this.notify(this.inputEvent(record,id,s,'needs_input',item.id,s.turnId,replayed));
      return;
    }
    if(record.type!=='response_item'&&item?.type!=='UserMessage')return;
    if(p.type==='function_call'&&/^(?:(?:functions|message_user)(?:\.|__))?request_user_input(?:_async)?$/.test(p.name??'')&&
       (!p.namespace||p.namespace==='functions'||p.namespace==='message_user')&&typeof p.call_id==='string'&&p.call_id&&
       !s.terminal&&!s.seenInputs.has(p.call_id)){
      let argumentsValue;try{argumentsValue=JSON.parse(p.arguments)}catch{return}
      if(!Array.isArray(argumentsValue?.questions)||!argumentsValue.questions.length)return;
      const asynchronous=p.name.endsWith('_async');
      s.seenInputs.add(p.call_id);
      s.inputs.set(p.call_id,{turnId:s.turnId,asynchronous,accepted:!asynchronous,remaining:new Set<number>(argumentsValue.questions.keys())});
      if(!asynchronous)this.notify(this.inputEvent(record,id,s,'needs_input',p.call_id,s.turnId,replayed));
      return;
    }
    if(p?.type==='function_call_output'){
      const input=s.inputs.get(p.call_id);if(!input)return;
      if(input.asynchronous){
        if(input.accepted)return;
        let output;try{output=JSON.parse(p.output)}catch{output=undefined}
        if(output?.accepted===true){
          input.accepted=true;this.notify(this.inputEvent(record,id,s,'needs_input',p.call_id,input.turnId,replayed));
        }
        else {
          s.inputs.delete(p.call_id);
          this.notify(this.inputEvent(record,id,s,'input_resolved',p.call_id,input.turnId,replayed));
        }
        return; // An asynchronous acknowledgement contains no user answer.
      }
      s.inputs.delete(p.call_id);
      this.notify(this.inputEvent(record,id,s,'input_resolved',p.call_id,input.turnId,replayed));
      return;
    }
    if(!s.inputs.size)return;
    const textParts=item?.type==='UserMessage'?item.content:p.type==='message'&&p.role==='user'?p.content:undefined;
    if(!Array.isArray(textParts))return;
    // The native desktop reply has a dedicated envelope and an encoded call ID.
    // Ordinary user messages and inter-agent messages cannot resolve questions.
    let content=textParts.filter((x:any)=>x?.type===(item?'text':'input_text')).map((x:any)=>x.text??'').join('\n').trim();
    const separator='\n## My request for Codex:\n';
    if(content.startsWith('# Context from my IDE setup:\n')&&content.includes(separator)){
      content=content.slice(content.lastIndexOf(separator)+separator.length).trim();
    }
    const envelope=/^<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>$/.exec(content);
    if(!envelope)return;
    let replies;try{replies=JSON.parse(envelope[1])}catch{return}
    if(!Array.isArray(replies))replies=[replies];
    const resolved:{callId:string;turnId:string}[]=[];
    const replyTurn=p.internal_chat_message_metadata_passthrough?.turn_id;
    for(const reply of replies){
      if(typeof reply?.answer!=='string'||!reply.answer.trim())continue;
      let tuple;try{tuple=JSON.parse(reply.questionItemId)}catch{continue}
      if(!Array.isArray(tuple)||tuple.length!==3||tuple[0]!=='request_user_input_async'||typeof tuple[1]!=='string'||!Number.isInteger(tuple[2]))continue;
      const input=s.inputs.get(tuple[1]);
      if(!input?.asynchronous||!input.accepted||input.turnId!==s.turnId||(replyTurn&&replyTurn!==input.turnId)||!input.remaining.has(tuple[2]))continue;
      input.remaining.delete(tuple[2]);
      if(!input.remaining.size){s.inputs.delete(tuple[1]);resolved.push({callId:tuple[1],turnId:input.turnId});}
    }
    for(const item of resolved)this.notify(this.inputEvent(record,id,s,'input_resolved',item.callId,item.turnId,replayed));
  }
  private relevant(line:string,s:ObservedSession):boolean {
    // Codex writes the discriminator before large content fields. Avoid
    // scanning the body of e.g. a context replacement or embedded image.
    const prefix=line.slice(0,1024);
    if(prefix.includes('"turn_context"'))return true;
    if(prefix.includes('"event_msg"')){
      if(/"(?:(?:task|turn)_(?:started|complete)|turn_aborted|context_compacted|agent_reasoning|sub_agent_activity)"/.test(prefix))return true;
      if(!prefix.includes('"item_completed"'))return false;
      if(/"(?:Reasoning|SubAgentActivity|ContextCompaction|FileChange|CommandExecution)"/.test(prefix))return true;
      if(prefix.includes('"AgentMessage"')&&line.includes('"questions"'))return true;
      return s.inputs.size>0&&prefix.includes('"UserMessage"')&&line.includes('send_user_message_question_reply');
    }
    if(!prefix.includes('"response_item"'))return false;
    if(s.inputs.size&&line.includes('send_user_message_question_reply'))return true;
    if(/"(?:custom_tool_call|function_call)"/.test(prefix))return /(?:request_user_input(?:_async)?|followup_task|exec_command|shell(?:_command)?|write_stdin|apply_patch)"/.test(prefix);
    if(prefix.includes('"reasoning"'))return true;
    return !!(s.inputs.size||s.signals?.hasPendingTools)&&/"(?:custom_tool_call|function_call)_output"/.test(prefix);
  }
  async poll(){
    if(this.busy)return;this.busy=true;
    try{
      // Monitor availability is a real readable-directory check, never a guess
      // about task state from missing events or quiet log timestamps.
      await readdir(this.root);
      await this.projects.refresh();
      if(Date.now()-this.refreshed>5000){
        this.files=await this.catalog(this.root);
        for(const session of this.sessions.values())session.candidates=undefined;
        await this.discover();this.refreshed=Date.now();
      }
      else for(const file of this.discoveryQueue.splice(0,8)){
        const meta=await this.metadata(file).catch(()=>undefined);
        if(!(typeof meta?.source==='object'&&meta.source?.subagent))this.track(meta?.id);
      }
      for(const [id,s] of this.sessions){
        // The catalog is stable between refreshes. Cache each match and reuse
        // its stat so quiet sessions need just one filesystem request per poll.
        s.candidates??=this.files.filter(f=>basename(f).includes(id));
        const entries=await Promise.all(s.candidates.map(async file=>{
          const value=await stat(file).catch(()=>undefined);return value?{file,mtime:value.mtimeMs,size:value.size}:undefined;
        }));
        const candidates=entries.filter((x):x is NonNullable<typeof x>=>!!x);
        candidates.sort((a,b)=>b.mtime-a.mtime);
        let selected:{file:string;size:number;meta:any}|undefined;
        for(const candidate of candidates){
          if(candidate.file===s.file){selected={...candidate,meta:{id,cwd:s.cwd,source:s.subagent?{subagent:{}}:'vscode'}};break;}
          const meta=await this.metadata(candidate.file);
          if(meta?.id===id){selected={...candidate,meta};break;}
        }
        if(!selected)continue;
        const {file,meta,size}=selected;
        if(file!==s.file || size<s.offset || (s.search&&size<s.search.size)){
          s.cwd=meta.cwd;s.subagent=typeof meta.source==='object'&&!!meta.source?.subagent;
          s.file=file;s.pending=undefined;s.skipPartial=false;s.offset=0;s.replayUntil=size;s.search={end:size,size};s.turnId=undefined;s.startedAt=undefined;
          s.terminal=false;s.outcome=undefined;s.inputSyncSignature=undefined;s.inputs.clear();s.seenInputs.clear();
          s.signals=undefined;s.projectSyncPending=true;
        }
        // Sidebar assignment is independent of cwd and may change without any
        // new lifecycle log bytes. Reconcile identity without starting a task.
        const projectId=this.projects.projectId(id,s.cwd);
        if(projectId!==s.projectId){
          s.projectId=projectId;
          s.projectSyncPending=true;
          if(s.turnId)this.syncProject(id,s);
        }
        if(s.search){
          const result=await this.initialOffset(file,s.search.end);
          if(result.offset===undefined){s.search.end=result.end;continue;}
          s.offset=result.offset;s.search=undefined;
          s.skipPartial=s.offset>0;
        }
        if(size===s.offset){
          if(s.projectSyncPending&&s.turnId)this.syncProject(id,s);
          await this.syncInputs(id,s);continue;
        }
        const data=Buffer.alloc(Math.min(size-s.offset,8*1024*1024));
        const f=await open(file,'r');let n:number;
        try{n=(await f.read(data,0,data.length,s.offset)).bytesRead;}finally{await f.close();}
        // Split records by byte offset before decoding. Both an append and a
        // bounded read can end in the middle of a multibyte path or reply.
        const readStart=s.offset-(s.pending?.length??0);
        const chunk=s.pending?Buffer.concat([s.pending,data.subarray(0,n)]):data.subarray(0,n);
        s.offset+=n;s.pending=undefined;
        let cursor=0;
        for(let end=chunk.indexOf(10);end>=0;end=chunk.indexOf(10,cursor)){
          const start=cursor;cursor=end+1;
          if(s.skipPartial){s.skipPartial=false;continue;}
          const line=chunk.toString('utf8',start,end);
          if(!this.relevant(line,s))continue;
          try{this.consume(JSON.parse(line),id,s,readStart+cursor<=s.replayUntil);}catch{}
        }
        if(!s.skipPartial&&cursor<chunk.length)s.pending=Buffer.from(chunk.subarray(cursor));
        // A persisted pending question can already know this turn. A replayed
        // start must not rewind it, so apply its current sidebar assignment as
        // separate metadata once catch-up has established the latest turn ID.
        if(s.projectSyncPending&&s.turnId)this.syncProject(id,s);
        if(s.offset===size)await this.syncInputs(id,s);
      }
      this.health.state='watching';this.health.lastPollAt=new Date().toISOString();
    }catch(error){this.health.state='unavailable';console.warn('Codex lifecycle read deferred:',(error as NodeJS.ErrnoException).code??'read_failed');}
    finally{
      this.busy=false;
      const next=JSON.stringify(this.getSignals());
      if(next!==this.lastSignals){this.lastSignals=next;this.onSignalsChanged?.();}
    }
  }
}
