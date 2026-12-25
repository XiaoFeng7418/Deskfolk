import assert from 'node:assert/strict';
import test from 'node:test';
import {ActivityRecap} from './recap.ts';
import {updateSessionActivities, type SessionActivities} from './activity.ts';
import type {PetEvent} from './types';

const noon = new Date(2026, 10, 10, 12).getTime();
const empty = {workingMs: 0, completedTurns: 0, projectCount: 0};
const success = {outcome: 'success'} as const;
const dsh = {sessionId: 'deepseek-harness:session', source: 'deepseek-harness'} as const;
const claude = {sessionId: 'claude-code:session', source: 'claude-code'} as const;

function fixture(now = noon, saved?: unknown) {
  let sessions: SessionActivities = {};
  const recap = new ActivityRecap(saved, now);
  function send(time: number, type: PetEvent['type'], extra: Partial<PetEvent> = {}) {
    const event: PetEvent = {type, createdAt: new Date(time).toISOString(), id: 'id', source: 'codex-log',
      read: false, sessionId: 'native_id', turnId: 'first_turn', projectPath: 'D:/Project/Private', ...extra};
    sessions = updateSessionActivities(sessions, event, time);
    return recap.observe(event, sessions[event.sessionId!], time);
  }
  return {recap, send, get sessions() { return sessions; }};
}

test('elapsed time is the union of working intervals across sessions and agents', () => {
  const {recap, send} = fixture();
  send(noon, 'work_started');
  send(noon + 100, 'work_started', {sessionId: 'other'});
  send(noon + 200, 'work_started', {...dsh, projectPath: 'd:/project/PRIVATE/'});
  send(noon + 300, 'work_started', {...claude, projectId: 'separate'});
  send(noon + 400, 'turn_ended', success);
  send(noon + 500, 'interrupted', {sessionId: 'other', outcome: 'interrupted'});
  send(noon + 600, 'task_complete', {...claude, ...success});
  send(noon + 700, 'turn_ended', {...dsh, outcome: 'failed'});
  assert.deepEqual(recap.snapshot('all', noon + 800), {workingMs: 700, projectCount: 2, completedTurns: 2});
  assert.deepEqual(recap.snapshot('codex', noon + 800), {workingMs: 500, projectCount: 1, completedTurns: 1});
  assert.deepEqual(recap.snapshot('deepseek', noon + 800), {workingMs: 500, projectCount: 1, completedTurns: 0});
  assert.deepEqual(recap.snapshot('claude', noon + 800), {workingMs: 300, projectCount: 1, completedTurns: 1});
});

test('waiting for input pauses the clock until the last native reply', () => {
  const {recap, send} = fixture();
  send(noon, 'work_started');
  send(noon + 100, 'needs_input', {nativeCallId: 'q1', nativeQuestion: true});
  send(noon + 120, 'needs_input', {nativeCallId: 'q2', nativeQuestion: true});
  send(noon + 150, 'input_resolved', {nativeCallId: 'q1'});
  send(noon + 190, 'input_resolved', {nativeCallId: 'q2'});
  send(noon + 200, 'needs_input', {nativeCallId: 'q3', nativeQuestion: true});
  send(noon + 220, 'turn_ended', success);
  send(noon + 240, 'input_resolved', {nativeCallId: 'q3'});
  assert.deepEqual(recap.snapshot('all', noon + 600), {workingMs: 110, projectCount: 1, completedTurns: 0});
});

test('replay, previews and child sessions never manufacture work or completions', () => {
  const {recap, send} = fixture();
  for (const extra of [{source: 'demo'}, {source: 'hook'}, {source: 'mcp'}, {replayed: true},
    {sessionId: 'child', isSubagent: true}] as const) {
    send(noon, 'work_started', extra);
    send(noon + 10, 'turn_ended', {...extra, ...success});
  }
  send(noon + 11, 'input_sync', {replayed: true, nativePendingInputIds: [], nativeTurnTerminal: true, ...success});
  assert.deepEqual(recap.snapshot('all', noon + 100), empty);
  assert.equal(recap.checkpoint(noon + 100), false);
});

test('only a new completed turn counts, irrespective of delivery ID or project changes', () => {
  const {recap, send} = fixture();
  send(noon, 'work_started');
  send(noon + 100, 'work_progress', {projectId: 'assigned'});
  send(noon + 120, 'turn_ended', success);
  send(noon + 150, 'task_complete', {...success, id: 'repeat'});
  send(noon + 170, 'work_started', {turnId: 'second', projectId: 'assigned'});
  send(noon + 200, 'turn_ended', success);
  assert.deepEqual(recap.snapshot('all', noon + 220), {workingMs: 170, projectCount: 1, completedTurns: 1});
  send(noon + 230, 'turn_ended', {turnId: 'second', ...success});
  assert.equal(recap.snapshot('all', noon + 230).completedTurns, 2);
});

test('only aggregates and fingerprints persist, no time accrues offline or on a historical start', () => {
  const first = fixture();
  first.send(noon, 'work_started', {message: 'private message'});
  first.send(noon + 10, 'turn_ended', success);
  first.send(noon + 20, 'work_started', dsh);
  let json = '';
  first.recap.flush(value => { json = JSON.stringify(value); }, noon + 30);
  assert.doesNotMatch(json, /native_id|private|first_turn|harness:session/i);
  assert.equal(first.recap.checkpoint(noon + 30), false);
  assert.equal(first.recap.checkpoint(noon + 31), true);
  const {recap, send} = fixture(noon + 500, JSON.parse(json));
  send(noon + 510, 'work_started', {replayed: true});
  send(noon + 520, 'turn_ended', success);
  send(noon + 530, 'work_started', {...dsh, replayed: true});
  send(noon + 540, 'input_sync', {...dsh, replayed: true, nativePendingInputIds: [], nativeTurnTerminal: false});
  send(noon + 560, 'input_sync', {...dsh, replayed: true, nativePendingInputIds: [], nativeTurnTerminal: true});
  assert.deepEqual(recap.snapshot('all', noon + 600), {workingMs: 40, completedTurns: 1, projectCount: 1});
});

test('midnight resets aggregates and carries over only time observed on the new local day', () => {
  const day = new Date(2026, 10, 11).getTime();
  const {recap, send} = fixture();
  send(noon, 'work_started', dsh);
  send(noon + 100, 'turn_ended', {...dsh, ...success});
  send(day - 500, 'work_started', {projectId: 'new'});
  const yesterday = recap.save(day - 100);
  const restarted = new ActivityRecap(yesterday, day);
  assert.deepEqual(restarted.snapshot('all', day), empty);
  assert.equal(restarted.checkpoint(day), true);
  send(day + 250, 'turn_ended', success);
  assert.deepEqual(recap.snapshot('all', day + 500), {workingMs: 250, completedTurns: 1, projectCount: 1});
});

test('invalid or unrecognized stored fields cannot be forwarded by the recap', () => {
  const saved = {day: new Date(noon).setHours(0, 0, 0, 0), completed: ['secret'], message: 'private',
    codex: {workingMs: -123, projects: ['D:/path'], completedTurns: '123'}, all: {projects: {}}};
  const recap = new ActivityRecap(saved, noon);
  assert.deepEqual(recap.snapshot('codex', noon), empty);
  assert.doesNotMatch(JSON.stringify(recap.save(noon)), /path|secret|private/);
});

test('a failed disk write remains pending until the same idle recap is saved successfully', () => {
  const {recap, send} = fixture();
  send(noon, 'work_started');
  send(noon + 20, 'turn_ended', success);
  let attempted: unknown;
  assert.throws(() => recap.flush(value => {
    attempted = value;
    throw new Error('disk full');
  }, noon + 30), /disk full/);
  assert.equal(recap.checkpoint(noon + 60), true);
  let saved: unknown;
  recap.flush(value => { saved = value; }, noon + 80);
  assert.deepEqual(saved, attempted);
  assert.equal(recap.checkpoint(noon + 90), false);
  recap.flush(() => assert.fail('unchanged data must not be rewritten'), noon + 100);
  const next = fixture(noon + 200, saved);
  next.send(noon + 220, 'work_started', {replayed: true});
  next.send(noon + 230, 'turn_ended', success);
  assert.deepEqual(next.recap.snapshot('all', noon + 300), {workingMs: 20, completedTurns: 1, projectCount: 1});
});

test('suspend and resume are idempotent and still reconcile ended sessions while asleep', () => {
  const {recap, send} = fixture();
  send(noon, 'work_started');
  send(noon + 10, 'work_started', dsh);
  recap.suspend(noon + 30);
  recap.suspend(noon + 40);
  send(noon + 2000, 'input_sync', {...dsh, replayed: true, nativePendingInputIds: [], nativeTurnTerminal: true});
  assert.equal(recap.snapshot('all', noon + 3000).workingMs, 30);
  recap.resume(noon + 4000);
  recap.resume(noon + 4010);
  send(noon + 4030, 'turn_ended', success);
  assert.deepEqual(recap.snapshot('all', noon + 5000), {workingMs: 60, completedTurns: 1, projectCount: 1});
  assert.deepEqual(recap.snapshot('deepseek', noon + 5000), {workingMs: 20, completedTurns: 0, projectCount: 1});
});

test('sleep across midnight clears yesterday without adding work or projects before wake', () => {
  const day = new Date(2026, 10, 11).getTime();
  const {recap, send} = fixture();
  send(day - 200, 'work_started');
  send(day - 190, 'work_started', {...dsh, projectId: 'cancelled'});
  recap.suspend(day - 100);
  assert.deepEqual(recap.snapshot('all', day + 200), empty);
  send(day + 300, 'input_sync', {...dsh, replayed: true, nativePendingInputIds: [], nativeTurnTerminal: true});
  recap.resume(day + 900);
  send(day + 950, 'turn_ended', success);
  assert.deepEqual(recap.snapshot('all', day + 1000), {workingMs: 50, completedTurns: 1, projectCount: 1});
  assert.deepEqual(recap.snapshot('deepseek', day + 1000), empty);
});

test('re-enabling the recap adopts only confirmed live parents, without backdating their starts', () => {
  const live = fixture();
  live.send(noon, 'work_started');
  live.send(noon, 'work_started', {...dsh, projectId: 'second'});
  live.send(noon, 'work_started', claude);
  live.send(noon + 20, 'needs_input', {...claude, nativeCallId: 'call', nativeQuestion: true});
  live.send(noon, 'work_started', {sessionId: 'child', isSubagent: true, projectId: 'child'});
  live.send(noon, 'work_started', {sessionId: 'inactive', projectId: 'past'});
  live.send(noon + 30, 'turn_ended', {sessionId: 'inactive', ...success});
  const active = live.sessions.native_id;
  const recap = new ActivityRecap(undefined, noon + 1000);
  recap.sync({...live.sessions,
    demo: {...active, sessionId: 'demo', projectId: 'fake'},
    hook: {...active, sessionId: 'hook', nativeTurnId: undefined, projectId: 'unconfirmed'},
    stale: {...active, sessionId: 'stale', nativeTurnId: 'old', projectId: 'stale'},
  }, noon + 1000);
  assert.deepEqual(recap.snapshot('all', noon + 1050), {workingMs: 50, completedTurns: 0, projectCount: 2});
  assert.deepEqual(recap.snapshot('claude', noon + 1050), empty);
  assert.equal(recap.snapshot('deepseek', noon + 1050).workingMs, 50);
  live.send(noon + 1070, 'turn_ended', success);
  recap.sync(live.sessions, noon + 1070);
  recap.sync({}, noon + 1110);
  assert.equal(recap.snapshot('codex', noon + 1200).workingMs, 70);
  assert.deepEqual(recap.snapshot('all', noon + 1200), {workingMs: 110, completedTurns: 0, projectCount: 2});
});

test('a partial or malformed startup snapshot cannot adopt a historical start', () => {
  const {recap, send} = fixture();
  send(noon, 'work_started', {replayed: true});
  send(noon + 10, 'work_progress');
  send(noon + 15, 'info');
  send(noon + 20, 'input_sync', {replayed: true, nativeTurnTerminal: false});
  assert.deepEqual(recap.snapshot('all', noon + 100), empty);
  send(noon + 110, 'input_sync', {replayed: true, nativeTurnTerminal: false, nativePendingInputIds: []});
  assert.equal(recap.snapshot('all', noon + 120).workingMs, 10);
});

test('a delayed completion from yesterday stops the clock without counting a completion today', () => {
  const day = new Date(2026, 10, 11).getTime();
  const {recap, send} = fixture();
  send(day - 100, 'work_started');
  send(day + 20, 'turn_ended', {...success, createdAt: new Date(day - 5).toISOString()});
  assert.deepEqual(recap.snapshot('all', day + 100), {workingMs: 20, completedTurns: 0, projectCount: 1});
});

test('a corrected directory delivered on completion replaces the provisional project', () => {
  const {recap, send} = fixture();
  send(noon, 'work_started');
  send(noon + 10, 'turn_ended', {...success, projectPath: 'D:/Corrected'});
  assert.deepEqual(recap.snapshot('all', noon + 20), {workingMs: 10, completedTurns: 1, projectCount: 1});
});
