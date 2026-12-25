import {readFile, stat} from 'node:fs/promises';
import type {BigIntStats} from 'node:fs';
import {isAbsolute, join, win32} from 'node:path';
import {isCodexSessionId} from '../shared/codex-session.ts';

const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const identity=(value:unknown):string|undefined=>isCodexSessionId(value)?value.toLowerCase():undefined;
const rootPath=(value:unknown):boolean=>typeof value==='string'&&value.length>0&&!value.includes('\0')&&(isAbsolute(value)||win32.isAbsolute(value));
const sections=['local-projects','thread-project-assignments','thread-project-membership-host-ids'];
const maxBytes=32*1024*1024;
// Include the exact file identity and change time. An atomic replacement or
// an in-place update can preserve both size and modification time.
const fingerprint=(info:BigIntStats)=>[info.dev,info.ino,info.ctimeNs,info.mtimeNs,info.size].join(':');

function validSections(value:unknown):value is Record<string,unknown>{
  if(!record(value))return false;
  // Missing sections are a valid empty catalog. Wrong section types can be an
  // incomplete Codex write and must not replace the last successful snapshot.
  return sections.every(key=>value[key]===undefined||record(value[key]));
}

/** A single read-only query keeps projects, membership and assignments consistent. */
function sqliteProjects(file:string):unknown{
  // Some older Electron builds omit node:sqlite. Resolve it only if needed so
  // the JSON reader and all other monitors remain usable on those runtimes.
  const sqlite=process.getBuiltinModule?.('node:sqlite');
  if(!sqlite?.DatabaseSync)return;
  const db=new sqlite.DatabaseSync(file,{readOnly:true});
  try{
    const rows=db.prepare(`SELECT key, CASE WHEN length(CAST(value AS BLOB)) <= ? THEN value END AS data
      FROM settings WHERE scope='global' AND key IN (?, ?, ?) LIMIT 4`).all(maxBytes,...sections);
    if(rows.length>sections.length)return;
    const value:Record<string,unknown>={};
    let remaining=maxBytes;
    for(const row of rows){
      if(typeof row.key!=='string'||!sections.includes(row.key)||Object.hasOwn(value,row.key)||typeof row.data!=='string')return;
      remaining-=Buffer.byteLength(row.data);
      if(remaining<0)return;
      value[row.key]=JSON.parse(row.data);
    }
    return value;
  }finally{db.close();}
}

/** Select stable local project IDs without retaining conversation text or titles. */
export function parseCodexProjectAssignments(value:unknown):Map<string,string>{
  const assignments=new Map<string,string>();
  if(!validSections(value))return assignments;
  const projects=value['local-projects']??{};
  const threads=value['thread-project-assignments']??{};
  const hosts=value['thread-project-membership-host-ids'] as Record<string,unknown>|undefined;
  const memberships=new Map<string,unknown>();
  for(const [key,host] of Object.entries(hosts??{})){
    const sessionId=identity(key);if(sessionId)memberships.set(sessionId,host);
  }
  const available=new Set<string>();
  for(const [key,project] of Object.entries(projects)){
    const id=identity(key);
    if(!id||!record(project)||identity(project.id)!==id||!Array.isArray(project.rootPaths)||!project.rootPaths.some(rootPath))continue;
    available.add(id);
  }
  for(const [key,assignment] of Object.entries(threads)){
    const sessionId=identity(key);
    if(!sessionId||!record(assignment)||assignment.projectKind!=='local')continue;
    const host=memberships.get(sessionId);
    // Missing membership is used by older local chats. Explicit remote/unknown
    // hosts and malformed memberships cannot establish a local sidebar ID.
    if(memberships.has(sessionId)&&(typeof host!=='string'||(host!=='local'&&!host.startsWith('local:'))))continue;
    const projectId=identity(assignment.projectId);
    if(projectId&&available.has(projectId))assignments.set(sessionId,`codex-local:${projectId}`);
  }
  return assignments;
}

/** Read Codex's local sidebar assignments without changing its state file. */
export class CodexProjectCatalog {
  private file:string;
  private database:string;
  private signature?:string;
  private assignments=new Map<string,string>();
  private names=new Map<string,string>();
  private refreshing?:Promise<void>;

  constructor(home:string){
    this.file=join(home,'.codex-global-state.json');
    this.database=join(home,'.codex-global-state.sqlite');
  }

  refresh():Promise<void>{
    if(this.refreshing)return this.refreshing;
    const pending=this.read();
    this.refreshing=pending;
    void pending.finally(()=>{if(this.refreshing===pending)this.refreshing=undefined;});
    return pending;
  }

  private async read():Promise<void>{
    try{
      const info=await stat(this.database,{bigint:true});
      // While a write-ahead log exists the database timestamp can remain
      // unchanged across commits. Read a fresh snapshot in that case.
      const wal=await stat(this.database+'-wal').catch(()=>undefined);
      const signature='sqlite:'+fingerprint(info);
      if(!wal&&signature===this.signature)return;
      const value=sqliteProjects(this.database);
      if(validSections(value)){
        this.apply(value,wal?'sqlite:wal':signature);
        return;
      }
    }catch{
      // A locked or malformed database is retried on the next poll.
    }
    // Desktop leaves the old JSON in place after migrating. Once we have a
    // valid SQLite snapshot, never resurrect stale assignments from that file.
    if(this.signature?.startsWith('sqlite:'))return;
    try{
      const before=await stat(this.file,{bigint:true});
      const signature=fingerprint(before);
      if(signature===this.signature||before.size>maxBytes)return;
      const value:unknown=JSON.parse(await readFile(this.file,'utf8'));
      if(!validSections(value))return;
      const after=await stat(this.file,{bigint:true});
      // Codex can replace this file while it is read. Retry on the next poll
      // instead of installing a snapshot assembled across different writes.
      if(fingerprint(after)!==signature)return;
      this.apply(value,signature);
    }catch{
      // Atomic replacement and partially written JSON are transient. Keep only
      // the last verified ID map, leave the signature untouched, and retry even
      // if the next stat reports the same size/mtime. A valid deletion applies.
    }
  }

  private apply(value:Record<string,unknown>,signature:string){
    this.assignments=parseCodexProjectAssignments(value);
    const names=new Map<string,string>();
    for(const [key,project] of Object.entries(value['local-projects']??{})){
      const id=identity(key);
      if(id&&record(project)&&identity(project.id)===id&&Array.isArray(project.rootPaths)&&project.rootPaths.some(rootPath)&&typeof project.name==='string'){
        const name=project.name.replace(/[\u0000-\u001f\u007f]/g,'').trim();if(name)names.set(`codex-local:${id}`,Array.from(name).slice(0,128).join(''));
      }
    }
    this.names=names;
    this.signature=signature;
  }

  projectId(sessionId:string,_cwd?:string):string|undefined{
    const id=identity(sessionId);
    // Worktrees and turns can change cwd while retaining a sidebar project.
    // Directory fallbacks remain the lifecycle consumer's responsibility.
    return id?this.assignments.get(id):undefined;
  }
  projectName(projectId:string):string|undefined{return this.names.get(projectId);}
}
