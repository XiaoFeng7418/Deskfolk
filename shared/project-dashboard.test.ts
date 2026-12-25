import test from 'node:test';import assert from 'node:assert/strict';
import {isCodexSessionId, projectDashboard} from './project-dashboard.ts';
import {updateSessionActivities} from './activity.ts';
import type {PetEvent,PetPreferences} from './types';
import type {SessionActivities} from './activity.ts';
const preferences:PetPreferences={language:'system',model:'flat-chibi',outfit:'uniform',scale:1,idleDance:true,reducedMotion:false,bubbleSeconds:8,startWithCodex:false,startWithClaudeCode:false,startWithDeepSeekHarness:false,followAgent:'all',doNotDisturb:false,notificationsEnabled:true,easterEggsEnabled:true};
const options={preferences,bridgeReady:true,monitor:{state:'watching' as const,lastPollAt:null,lastEventAt:null,observedSessions:4,discoveryPending:0}};
const time='2026-10-06T00:00:00Z';
const worker=(id:string,projectId?:string)=>({sessionId:id,phase:'working' as const,turnId:id,nativeTurnId:id,projectPath:'D:/Fixture/Shared',projectId,updatedAt:time});
test('sidebar projects sharing a directory remain two; multiple chats per project count once',()=>{const data=projectDashboard({a:worker('a','one'),b:worker('b','two'),c:worker('c','one'),child:{...worker('child','three'),isSubagent:true}},[],options);assert.equal(data.workingProjectCount,2);assert.equal(data.projects.length,2);assert.equal(data.projects.find(p=>p.key==='project:one')?.workingSessionCount,2);});
test('directory fallback dedupes aliases; unknown project workers remain visibly unidentified',()=>{const data=projectDashboard({a:worker('a'),b:{...worker('b'),projectPath:'d:\\fixture\\shared\\'},u:{...worker('u'),projectPath:undefined}},[],options);assert.equal(data.workingProjectCount,1);assert.equal(data.projects.length,2);assert.equal(data.projects.find(p=>p.key.startsWith('unknown:'))?.name,'未归属项目');});
test('asking project does not hide another project still working',()=>{const data=projectDashboard({a:{...worker('a','one'),phase:'asking',waitingFor:'input',pendingInputIds:['question']},b:worker('b','two')},[],options);assert.equal(data.workingProjectCount,1);assert.equal(data.pendingRequestCount,1);assert.equal(data.projects[0].state,'asking');});
test('a newer successful inactive chat supersedes an old pause in the same project',()=>{const sessions:SessionActivities={a:{...worker('a','one'),phase:'idle'},b:{...worker('b','one'),phase:'idle',updatedAt:'2026-10-06T00:01:00Z'}};const e=(id:string,type:'interrupted'|'turn_ended',outcome:'interrupted'|'success'):PetEvent=>({id,sessionId:id,turnId:id,type,outcome,source:'codex-log',createdAt:sessions[id].updatedAt,read:false});const data=projectDashboard(sessions,[e('b','turn_ended','success'),e('a','interrupted','interrupted')],options);assert.equal(data.projects[0].state,'completed');});
test('panel events exclude demo and replay and never expose tool bodies',()=>{const e:PetEvent={id:'a',type:'interrupted',outcome:'failed',source:'codex-log',createdAt:time,read:false,message:'private tool text'};const data=projectDashboard({},[e,{...e,id:'b',source:'demo'},{...e,id:'c',replayed:true}],options);assert.equal(data.recentEvents.length,1);assert.equal(data.recentEvents[0].label,'任务失败');assert(!JSON.stringify(data).includes('private tool text'));});
test('pending request count reflects only unresolved native questions',()=>{const data=projectDashboard({a:{...worker('a','one'),phase:'asking',pendingInputIds:['q1','q2','legacy:input'],pendingApprovalIds:['p1']}},[],options);assert.equal(data.pendingRequestCount,2);assert.equal(data.approvalSupport,'native-questions-only');});
test('terminal outcome remains available after bounded event history is gone',()=>{const data=projectDashboard({a:{...worker('a','one'),phase:'idle',terminalOutcome:'quota_exhausted'}},[],options);assert.equal(data.projects[0].state,'quota_exhausted');});
test('pending counts require individual current native IDs and ignore placeholders, approvals and previews',()=>{
 const data=projectDashboard({
  empty:{...worker('empty','empty'),phase:'asking'},
  legacy:{...worker('legacy','legacy'),phase:'asking',pendingInputIds:['legacy:input'],pendingApprovalIds:['approval'],terminal:true,terminalOutcome:'success'},
  unknown:{...worker('unknown','unknown'),nativeTurnId:undefined,phase:'asking',pendingInputIds:['question']},
  outdated:{...worker('outdated','outdated'),nativeTurnId:'older-turn',phase:'asking',pendingInputIds:['question']},
  native:{...worker('native','native'),phase:'asking',pendingInputIds:['q1','q2','q1'],resolvedInputIds:['q1']},
  child:{...worker('child','child'),isSubagent:true,phase:'asking',pendingInputIds:['child-question']},
  demo:{...worker('demo','demo'),phase:'asking',pendingInputIds:['demo-question']},
 },[],options);
 assert.equal(data.pendingRequestCount,1);
 assert.equal(data.projects.find(p=>p.key==='project:native')?.state,'asking');
 assert.equal(data.projects.find(p=>p.key==='project:legacy')?.state,'completed');
 for(const key of ['empty','unknown','outdated'])assert.equal(data.projects.find(p=>p.key===`project:${key}`)?.state,'idle');
 assert.equal(data.projects.some(p=>p.key==='project:demo'||p.key==='project:child'),false);
});
test('internal native snapshots stay out of recent events and do not imply approval support',()=>{
 const snapshot:PetEvent={id:'snapshot',type:'input_sync',source:'codex-log',sessionId:'a',turnId:'a',nativeTurnTerminal:false,nativePendingInputIds:[],createdAt:time,read:false};
 const approval:PetEvent={...snapshot,id:'approval',type:'approval_needed',source:'hook',nativeApproval:true};
 const data=projectDashboard({a:worker('a')},[snapshot,approval],options);
 assert.equal(data.recentEvents.some(e=>e.id==='snapshot'),false);
 assert.equal(data.approvalSupport,'native-questions-only');assert.equal(data.pendingRequestCount,0);
});

const first = '00000000-0000-7000-8000-000000000001';
const second = '00000000-0000-7000-8000-000000000002';
const third = '00000000-0000-7000-8000-000000000003';
test('thread links select a pending question, then active work, then the most recent native turn', () => {
  const sessions: SessionActivities = {
    [third]: {...worker(third), phase: 'idle', updatedAt: '2026-10-06T00:05:00Z'},
    [second]: {...worker(second), updatedAt: '2026-10-06T00:04:00Z'},
    [first]: {...worker(first), phase: 'asking', pendingInputIds: ['q']},
    child: {...worker('00000000-0000-7000-8000-000000000004'), isSubagent: true,
      phase: 'asking', pendingInputIds: ['q'], updatedAt: '2026-10-06T00:06:00Z'},
  };
  const selected = () => projectDashboard(sessions, [], options).projects[0].codexSessionId;
  assert.equal(selected(), first);
  sessions[first].resolvedInputIds = ['q'];
  assert.equal(selected(), second);
  sessions[first].phase = 'working';
  assert.equal(selected(), second);
  sessions[second].phase = 'idle';
  assert.equal(selected(), first);
  sessions[first].phase = 'idle';
  assert.equal(selected(), third);
});

test('only current native Codex turns with canonical local IDs can provide a target', () => {
  for (const id of [null, undefined, '', first + '/settings', first + '?query', first + '\n',
    'claude-code:' + first, 'deepseek-harness:' + first, 'codex://threads/' + first, 'invalid']) {
    assert.equal(isCodexSessionId(id), false);
  }
  const start: PetEvent = {id: 'begin', type: 'work_started', sessionId: first, turnId: 't',
    source: 'hook', createdAt: time, read: false};
  const hooked = updateSessionActivities({}, start);
  assert.equal(projectDashboard(hooked, [], options).projects[0].codexSessionId, undefined);
  const native = updateSessionActivities(hooked, {...start, source: 'codex-log'});
  assert.equal(projectDashboard(native, [], options).projects[0].codexSessionId, first);
  native[first].turnId = 'stale';
  assert.equal(projectDashboard(native, [], options).projects[0].codexSessionId, undefined);
  const others = {a: worker('deepseek-harness:' + first), b: worker('claude-code:' + second)};
  assert.equal(projectDashboard(others, [], options).projects[0].codexSessionId, undefined);
});

test('a follow filter keeps the recap, session links, events and Codex signals in scope', () => {
  const dsh = 'deepseek-harness:d';
  const sessions = {[first]: worker(first, 'one'), [dsh]: worker(dsh, 'two')};
  const event: PetEvent = {id: 'c', source: 'codex-log', type: 'work_started', sessionId: first, createdAt: time, read: false};
  const history: PetEvent[] = [event, {...event, id: 'd', source: 'deepseek-harness', sessionId: dsh}];
  const recap = {workingMs: 120_000, completedTurns: 4, projectCount: 1};
  const codexSignals = {activeSubagentCount: 3, thinking: true, compactedAt: time};
  const codex = projectDashboard(sessions, history, {...options, recap, codexSignals,
    preferences: {...preferences, followAgent: 'codex'}});
  assert.deepEqual(codex.recap, recap);
  assert.deepEqual(codex.codexSignals, codexSignals);
  assert.equal(codex.workingProjectCount, 1);
  assert.deepEqual(codex.projects.map(project => project.codexSessionId), [first]);
  assert.deepEqual(codex.recentEvents.map(e => e.id), ['c']);
  const deepseek = projectDashboard(sessions, history, {...options, codexSignals,
    preferences: {...preferences, followAgent: 'deepseek'}});
  assert.equal(deepseek.codexSignals, undefined);
  assert.equal(deepseek.recap, undefined);
  assert.equal(deepseek.projects.length, 1);
  assert.equal(deepseek.projects[0].codexSessionId, undefined);
  assert.deepEqual(deepseek.recentEvents.map(e => e.id), ['d']);
});

test('only live Harness children appear in the separate subagent count', () => {
  const child = {...worker('deepseek-harness:child'), isSubagent: true};
  const sessions: SessionActivities = {
    child, idle: {...child, sessionId: 'deepseek-harness:done', phase: 'idle'},
    ended: {...child, sessionId: 'deepseek-harness:ended', terminal: true},
    codex: {...child, sessionId: first},
  };
  const all = projectDashboard(sessions, [], options);
  assert.equal(all.deepSeekSubagentCount, 1);
  assert.equal(all.workingProjectCount, 0);
  assert.equal(all.projects.length, 0);
  const codex = projectDashboard(sessions, [], {...options, preferences: {...preferences, followAgent: 'codex'}});
  assert.equal(codex.deepSeekSubagentCount, 0);
});

test('a Harness approval counts as one request and stops outranking input once answered', () => {
  const id = 'deepseek-harness:work';
  const sessions: SessionActivities = {[id]: {...worker(id), phase: 'asking',
    pendingInputIds: ['permission', 'question'], pendingApprovalIds: ['permission', 'stale']}};
  const event: PetEvent = {id: 'request', source: 'deepseek-harness', type: 'needs_input', sessionId: id,
    nativeCallId: 'permission', nativeQuestion: true, nativeApproval: true, createdAt: time, read: false};
  const active = projectDashboard(sessions, [event], options);
  assert.equal(active.projects[0].state, 'approval');
  assert.equal(active.recentEvents[0].label, '等待授权');
  assert.equal(active.pendingRequestCount, 2);
  sessions[id].resolvedInputIds = ['permission'];
  const answered = projectDashboard(sessions, [], options);
  assert.equal(answered.projects[0].state, 'asking');
  assert.equal(answered.pendingRequestCount, 1);
  const codex = projectDashboard({[first]: {...sessions[id], sessionId: first, resolvedInputIds: []}}, [], options);
  assert.equal(codex.projects[0].state, 'asking');
});
