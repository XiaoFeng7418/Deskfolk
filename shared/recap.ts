import {createHash} from 'node:crypto';
import {isSuccessfulCompletion, pendingNativeInputIds, projectIdentity, type SessionActivities, type SessionActivity} from './activity.ts';
import {eventAgent, FOLLOW_AGENTS, follows, sessionAgent, type AgentName, type FollowAgent} from './agents.ts';
import {hasNativeInputIdentity, isNativeLifecycleSource, isNativeRequestId} from './reminders.ts';
import type {PetEvent} from './types';

export interface DailyRecap {
  workingMs: number;
  completedTurns: number;
  projectCount: number;
}

interface WorkingSession {agent: AgentName; project?: string; turn: string; observedToday: boolean}
interface Totals {workingMs: number; completedTurns: number; projects: Set<string>}
const totals = (): Totals => ({workingMs: 0, completedTurns: 0, projects: new Set()});
const emptyDay = () => ({all: totals(), codex: totals(), deepseek: totals(), claude: totals()});
const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32);
const MAX_PROJECTS = 2048;
const MAX_RECENT_TURNS = 4096;

function confirmedParent(session: SessionActivity): boolean {
  return !session.isSubagent && session.sessionId !== 'demo' && isNativeRequestId(session.sessionId) &&
    isNativeRequestId(session.turnId) && session.nativeTurnId === session.turnId;
}

function identify(session: SessionActivity, agent: AgentName, observedToday: boolean): WorkingSession {
  const path = projectIdentity(session.projectPath);
  const project = session.projectId ? digest('id:' + session.projectId) : path && digest('dir:' + path);
  const turn = digest(JSON.stringify([agent, session.sessionId, session.turnId]));
  return {agent, project, turn, observedToday};
}

function restoreIds(value: unknown, limit: number) {
  return new Set<string>(Array.isArray(value) ? value.slice(-limit).filter(id =>
    typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)) : []);
}

/** Local time observed in the working phase. Parallel sessions share a clock.
 * Store one day's aggregates and bounded fingerprints only. A restart must
 * establish the live set again before time can accrue. */
export class ActivityRecap {
  private day: number;
  private last: number;
  private data = emptyDay();
  private working = new Map<string, WorkingSession>();
  private completed = new Set<string>();
  private dirty = false;
  private suspended = false;

  constructor(saved?: unknown, now = Date.now()) {
    this.day = midnight(now);
    this.last = now;
    if (!saved || typeof saved !== 'object' || !('day' in saved)) return;
    if (saved.day !== this.day) { this.dirty = true; return; }
    const record = saved as Record<string, unknown>;
    this.completed = restoreIds(record.completed, MAX_RECENT_TURNS);
    for (const choice of FOLLOW_AGENTS) {
      const stored = record[choice] as Partial<Totals> | undefined;
      if (!stored) continue;
      const {workingMs, completedTurns} = stored;
      if (typeof workingMs === 'number' && Number.isSafeInteger(workingMs) && workingMs >= 0)
        this.data[choice].workingMs = Math.min(workingMs, now - this.day);
      if (typeof completedTurns === 'number' && Number.isSafeInteger(completedTurns) && completedTurns >= 0)
        this.data[choice].completedTurns = completedTurns;
      this.data[choice].projects = restoreIds(stored.projects, MAX_PROJECTS);
    }
  }

  private advance(now: number) {
    const day = midnight(now);
    if (day !== this.day) {
      this.data = emptyDay();
      this.completed.clear();
      for (const session of this.working.values()) session.observedToday = !this.suspended;
      this.last = this.day = day;
      this.dirty = true;
    }
    if (now <= this.last) return;
    if (!this.suspended && this.working.size) {
      const live = new Set([...this.working.values()].map(session => session.agent));
      for (const agent of live) this.data[agent].workingMs += now - this.last;
      this.data.all.workingMs += now - this.last;
      this.dirty = true;
    }
    this.last = now;
  }

  suspend(now = Date.now()) {
    this.advance(now);
    this.suspended = true;
  }

  resume(now = Date.now()) {
    if (!this.suspended) return;
    this.advance(now);
    this.suspended = false;
    for (const session of this.working.values()) {
      if (!session.observedToday) this.dirty = true;
      session.observedToday = true;
    }
  }

  /** Re-enable from the application's live session map. Never pass a cached
   * activity file here. Startup waits for authoritative native snapshots. */
  sync(sessions: SessionActivities, now = Date.now()) {
    this.advance(now);
    const next = new Map<string, WorkingSession>();
    for (const [id, session] of Object.entries(sessions)) {
      if (id !== session.sessionId || !confirmedParent(session) || session.phase !== 'working' ||
          session.terminal || pendingNativeInputIds(session).length) continue;
      const item = identify(session, sessionAgent(id), !this.suspended);
      const previous = this.working.get(id);
      if (previous?.turn === item.turn) item.observedToday ||= previous.observedToday;
      if (previous?.turn !== item.turn || previous.project !== item.project) this.dirty = true;
      next.set(id, item);
    }
    for (const [id, previous] of this.working) {
      if (next.get(id)?.turn === previous.turn) continue;
      this.recordProject(previous);
      this.dirty = true;
    }
    this.working = next;
  }

  private recordProject({project, agent, observedToday}: WorkingSession) {
    if (!project || !observedToday) return;
    for (const group of [this.data[agent], this.data.all]) {
      if (group.projects.size < MAX_PROJECTS) group.projects.add(project);
    }
  }

  /** Pass the session after updateSessionActivities so stale turns, partial
   * replies and rejected lifecycle transitions cannot restart a clock. */
  observe(event: PetEvent, session?: SessionActivity, now = Date.now()): boolean {
    if (!isNativeLifecycleSource(event.source) || event.isSubagent || !session || !confirmedParent(session) ||
        event.sessionId !== session.sessionId || event.turnId !== session.turnId ||
        (event.replayed && event.type !== 'input_sync')) return false;
    if (event.type === 'input_sync' && (event.source === 'claude-code' ||
        !Array.isArray(event.nativePendingInputIds) || typeof event.nativeTurnTerminal !== 'boolean')) return false;
    const previous = this.working.get(event.sessionId);
    const working = session.phase === 'working' && !session.terminal;
    this.advance(now);
    const current = identify(session, eventAgent(event.source)!, !this.suspended);
    const {turn, agent} = current;
    // Metadata and unrelated notifications cannot adopt a historical start.
    if (working && previous?.turn !== turn && event.type !== 'work_started' && event.type !== 'input_sync' &&
        !(event.type === 'input_resolved' && hasNativeInputIdentity(event))) return false;
    if (previous?.turn === turn) {
      current.observedToday ||= previous.observedToday;
      current.project ??= previous.project;
    }
    const success = isSuccessfulCompletion(event) && session.phase === 'idle' && session.terminal &&
      midnight(Date.parse(event.createdAt)) === this.day && !this.completed.has(turn);
    if (!success && (working ? previous?.turn === turn && previous.project === current.project : !previous)) return false;

    if (previous && previous.turn !== turn) this.recordProject(previous);
    if (working) this.working.set(event.sessionId, current);
    else {
      this.working.delete(event.sessionId);
      // A terminal record can supply the final directory for this same turn.
      if (success) current.observedToday = true;
      if (success || previous?.turn === turn) this.recordProject(current);
    }
    if (success) {
      this.completed.add(turn);
      if (this.completed.size > MAX_RECENT_TURNS) this.completed.delete(this.completed.values().next().value!);
      this.data[agent].completedTurns++;
      this.data.all.completedTurns++;
    }
    this.dirty = true;
    return true;
  }

  private projects(choice: FollowAgent) {
    // Resolve a late sidebar assignment before committing a directory fallback.
    const projects = new Set(this.data[choice].projects);
    for (const {agent, project, observedToday} of this.working.values()) {
      if (observedToday && project && follows(choice, agent) && projects.size < MAX_PROJECTS) projects.add(project);
    }
    return projects;
  }

  snapshot(choice: FollowAgent = 'all', now = Date.now()): DailyRecap {
    this.advance(now);
    const {workingMs, completedTurns} = this.data[choice];
    return {workingMs, completedTurns, projectCount: this.projects(choice).size};
  }

  checkpoint(now = Date.now()): boolean {
    this.advance(now);
    return this.dirty;
  }

  save(now = Date.now()) {
    this.advance(now);
    return {day: this.day, completed: [...this.completed], ...Object.fromEntries(FOLLOW_AGENTS.map(choice =>
      [choice, {...this.data[choice], projects: [...this.projects(choice)]}]))};
  }

  /** Only acknowledge a checkpoint after the synchronous write succeeds. */
  flush(write: (value: unknown) => void, now = Date.now()) {
    if (!this.checkpoint(now)) return;
    write(this.save(now));
    this.dirty = false;
  }
}
