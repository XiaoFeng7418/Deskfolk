import {translate, type AppLocale} from './i18n.ts';
import {eventAgent, follows, sessionAgent} from './agents.ts';
import {isCodexSessionId} from './codex-session.ts';
import {pendingNativeInputIds, projectIdentity, type SessionActivities, type SessionActivity} from './activity.ts';
import type {PetEvent, PetPreferences, ProjectDashboardData} from './types';

type DashboardProject = ProjectDashboardData['projects'][number];
type ProjectState = DashboardProject['state'];
const rank: Record<ProjectState, number> = {
  approval: 8, asking: 7, working: 6, quota_exhausted: 5, failed: 4, paused: 3, completed: 2, idle: 1,
};

export {isCodexSessionId};

/** Claude and DSH namespace their IDs. A bare UUID still needs a native turn
 * matching the current one. A project name or an unconfirmed hook won't do. */
function codexTarget(session: SessionActivity, state: ProjectState) {
  if (!isCodexSessionId(session.sessionId) || !session.turnId || session.nativeTurnId !== session.turnId) return;
  return {
    id: session.sessionId,
    priority: state === 'asking' ? 2 : state === 'working' ? 1 : 0,
    updatedAt: Date.parse(session.updatedAt) || 0,
  };
}

export function dashboardEventLabel(event: PetEvent, locale: AppLocale = 'zh-CN'): string {
  const t = (message: string) => translate(locale, message);
  if (event.outcome === 'failed') return t('任务失败');
  if (event.outcome === 'quota_exhausted') return t('额度耗尽');
  if (event.source === 'deepseek-harness' && event.nativeApproval && event.type === 'needs_input') return t('等待授权');
  return t({
    work_started: '开始工作', work_progress: '状态已同步', approval_needed: '等待授权',
    approval_resolved: '授权等待已解除', needs_input: '等待回答', input_resolved: '问题已处理',
    input_sync: '状态已同步', turn_ended: event.outcome === 'success' ? '成功完成' : '本轮停止',
    interrupted: '暂停／停止', task_complete: '任务完成', stage_complete: '阶段完成', info: '通知',
  }[event.type]);
}

function state(session: SessionActivity, pending: string[], last?: PetEvent): ProjectState {
  if (pending.length) {
    return sessionAgent(session.sessionId) === 'deepseek' && pending.some(id => session.pendingApprovalIds?.includes(id))
      ? 'approval' : 'asking';
  }
  if (session.phase === 'working') return 'working';
  const outcome = session.terminalOutcome ?? last?.outcome;
  if (outcome === 'failed' || outcome === 'quota_exhausted') return outcome;
  if (outcome === 'interrupted' || last?.type === 'interrupted') return 'paused';
  if (outcome === 'success') return 'completed';
  return 'idle';
}

export function projectDashboard(sessions: SessionActivities, history: PetEvent[], options: {
  locale?: AppLocale;
  preferences: PetPreferences;
  bridgeReady: boolean;
  monitor: ProjectDashboardData['monitor'];
  projectName?: (id: string) => string | undefined;
  now?: string;
  recap?: ProjectDashboardData['recap'];
  codexSignals?: ProjectDashboardData['codexSignals'];
}): ProjectDashboardData {
  const locale = options.locale ?? 'zh-CN';
  const t = (message: string) => translate(locale, message);
  const choice = options.preferences.followAgent;
  const events = history.filter(e => !e.isSubagent && e.source !== 'demo' && !e.replayed &&
    e.type !== 'input_sync' && follows(choice, eventAgent(e.source)));
  const projects = new Map<string, DashboardProject>();
  const targets = new Map<string, NonNullable<ReturnType<typeof codexTarget>>>();
  let pendingRequestCount = 0;
  let workingProjectCount = 0;
  let deepSeekSubagentCount = 0;
  for (const session of Object.values(sessions)) {
    const agent = sessionAgent(session.sessionId);
    if (session.sessionId === 'demo' || !follows(choice, agent)) continue;
    if (session.isSubagent) {
      if (agent === 'deepseek' && session.phase === 'working' && !session.terminal) deepSeekSubagentCount++;
      continue;
    }
    const path = projectIdentity(session.projectPath);
    const key = session.projectId ? 'project:' + session.projectId : path ? 'directory:' + path : 'unknown:' + session.sessionId;
    const last = events.find(e => e.sessionId === session.sessionId && (!e.turnId || e.turnId === session.turnId));
    const pending = session.phase === 'asking' ? pendingNativeInputIds(session) : [];
    pendingRequestCount += pending.length;
    const currentState = state(session, pending, last);
    let item = projects.get(key);
    if (!item) {
      const name = (session.projectId && options.projectName?.(session.projectId)) || last?.project ||
        path?.split('/').filter(Boolean).at(-1) || t('未归属项目');
      item = {key, name, path: session.projectPath, state: currentState, sessionCount: 0, workingSessionCount: 0,
        lastEventAt: session.updatedAt, lastEventLabel: last ? dashboardEventLabel(last, locale) : t('等待状态同步')};
      projects.set(key, item);
    } else {
      // Active requests outrank recent completions. For inactive sessions the latest outcome wins.
      const newer = Date.parse(session.updatedAt) >= Date.parse(item.lastEventAt);
      if (rank[currentState] >= rank.working ? rank[currentState] > rank[item.state] : newer && rank[item.state] < rank.working) {
        item.state = currentState;
      }
      if (newer) {
        item.lastEventAt = session.updatedAt;
        item.lastEventLabel = last ? dashboardEventLabel(last, locale) : t('状态已同步');
      }
    }
    item.sessionCount++;
    if (session.phase === 'working') {
      // Match dominantActivity: unidentified sessions have a card, but no project identity to count.
      if (!item.workingSessionCount && (session.projectId || path)) workingProjectCount++;
      item.workingSessionCount++;
    }
    const candidate = codexTarget(session, currentState);
    const chosen = targets.get(key);
    if (candidate && (!chosen || candidate.priority > chosen.priority ||
        candidate.priority === chosen.priority && candidate.updatedAt > chosen.updatedAt)) {
      targets.set(key, candidate);
      item.codexSessionId = candidate.id;
    }
  }
  return {
    locale, capturedAt: options.now ?? new Date().toISOString(), bridgeReady: options.bridgeReady,
    monitor: options.monitor, approvalSupport: 'native-questions-only', recap: options.recap,
    codexSignals: follows(choice, 'codex') ? options.codexSignals : undefined,
    workingProjectCount, pendingRequestCount, deepSeekSubagentCount,
    projects: [...projects.values()].sort((a, b) => rank[b.state] - rank[a.state] || Date.parse(b.lastEventAt) - Date.parse(a.lastEventAt)),
    recentEvents: events.slice(0, 20).map(e => ({id: e.id, project: e.project, label: dashboardEventLabel(e, locale), createdAt: e.createdAt})),
    preferences: {...options.preferences},
  };
}
