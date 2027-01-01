import {locale, setLocale, t} from './i18n';
import {resolveLocale} from '../shared/i18n';
import type { ProjectDashboardData } from '../shared/types';
import './projects-view.css';
import { mountTitleBar } from './window-chrome';
import {filterProjects, type ProjectFilter} from './project-filter';
import {createOperationStatus} from './operation-status';

type DashboardProject = ProjectDashboardData['projects'][number];

const STATE_LABELS: Record<DashboardProject['state'], string> = {
  working: '工作中',
  asking: '等回答',
  approval: '等授权',
  paused: '已暂停',
  failed: '失败',
  quota_exhausted: '额度耗尽',
  completed: '已完成',
  idle: '待机',
};

const STATE_ORDER: Record<DashboardProject['state'], number> = {
  approval: 0,
  asking: 1,
  working: 2,
  failed: 3,
  quota_exhausted: 4,
  paused: 5,
  completed: 6,
  idle: 7,
};

const MONITOR_LABELS: Record<ProjectDashboardData['monitor']['state'], string> = {
  starting: '正在读取',
  watching: '正在观察',
  unavailable: '暂不可用',
  disabled: '已关闭',
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function copy<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, message: string): HTMLElementTagNameMap[K] {
  const node = element(tag, className, t(message));
  node.dataset.i18n = message;
  return node;
}

function setText(node: HTMLElement, text: string) {
  if (node.textContent !== text) node.textContent = text;
}

function formatTime(value: string | null | undefined, includeDate = false): string {
  if (!value) return t('尚无记录');
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return t('尚无记录');
  return new Intl.DateTimeFormat(locale(), {
    ...(includeDate ? { month: '2-digit', day: '2-digit' } as const : {}),
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

function metric(label: string) {
  const card = element('div', 'projects-metric');
  const number = element('strong', 'projects-metric-number', '—');
  card.append(number, copy('span', 'projects-metric-label', label));
  return { card, number };
}

function workingTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (locale() === 'en') {
    if (!minutes) return `${seconds}s`;
    return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
  }
  if (!minutes) return `${seconds} 秒`;
  return hours ? `${hours} 小时 ${minutes % 60} 分钟` : `${minutes} 分钟`;
}

function dailyRecap() {
  const section = element('section', 'projects-recap');
  section.hidden = true;
  const heading = element('h2', 'projects-section-title');
  const projects = element('span', '');
  const turns = element('span', '');
  const duration = element('span', '');
  section.append(heading, projects, turns, duration);
  function render(recap: ProjectDashboardData['recap']) {
    section.hidden = !recap;
    if (!recap) return;
    const {projectCount, completedTurns, workingMs} = recap;
    const en = locale() === 'en';
    const empty = !projectCount && !completedTurns && !workingMs;
    setText(heading, en ? 'Today' : '今日小结');
    turns.hidden = duration.hidden = empty;
    if (empty) {
      setText(projects, en ? 'No activity yet today' : '今天还没有工作记录');
      return;
    }
    setText(projects, en ? `${projectCount} ${projectCount === 1 ? 'project' : 'projects'}` : `${projectCount} 个项目`);
    setText(turns, en ? `${completedTurns} ${completedTurns === 1 ? 'turn' : 'turns'} completed` : `已完成 ${completedTurns} 轮`);
    setText(duration, en ? `${workingTime(workingMs)} active` : `工作 ${workingTime(workingMs)}`);
    duration.title = en ? 'Excludes waiting time. Overlapping sessions count once.' : '不含等待时间，并行会话的工作时长只计算一次。';
  }
  return {section, render};
}

function subagentLabel(count: number) {
  return locale() === 'en' ? count + (count === 1 ? ' active subagent' : ' active subagents') : count + ' 个子代理工作中';
}

/** These signals span projects. Keep them outside the cards. */
function codexActivity() {
  const section = element('section', 'projects-codex-activity');
  section.hidden = true;
  const subagents = element('span', '');
  const thinking = element('span', 'projects-thinking');
  const compaction = element('span', '');
  section.append(element('h2', 'projects-section-title', 'Codex'), subagents, thinking, compaction);
  function render(signals: ProjectDashboardData['codexSignals']) {
    section.hidden = !signals;
    if (!signals) return;
    const en = locale() === 'en';
    setText(subagents, subagentLabel(signals.activeSubagentCount));
    thinking.hidden = !signals.thinking;
    setText(thinking, en ? 'Thinking' : '正在思考');
    compaction.hidden = !signals.compactedAt || !Number.isFinite(Date.parse(signals.compactedAt));
    if (!compaction.hidden) {
      const at = formatTime(signals.compactedAt);
      setText(compaction, en ? 'Context compacted at ' + at : at + ' 已压缩上下文');
    }
  }
  return {section, render};
}

function projectCard(project: DashboardProject, openThread: (id: string, button: HTMLButtonElement) => void): HTMLElement {
  const card = element('article', 'projects-card');
  card.dataset.projectKey = project.key;
  card.dataset.state = project.state;
  const heading = element('div', 'projects-card-heading');
  const title = element('h3', 'projects-card-title', project.name || t('未命名项目'));
  const badge = element('span', 'projects-state', t(STATE_LABELS[project.state]));
  badge.dataset.state = project.state;
  heading.append(title, badge);
  card.append(heading);
  if (project.path) {
    const path = element('p', 'projects-path', project.path);
    path.title = project.path;
    card.append(path);
  }
  const sessions = element('p', 'projects-sessions');
  const sessionCount = Math.max(0, project.sessionCount);
  const workingCount = Math.max(0, project.workingSessionCount);
  sessions.textContent = (sessionCount === 1 ? t('1 个会话') : t('{count} 个会话', {count: sessionCount})) + (workingCount ? t(' · {count} 个正在工作', {count: workingCount}) : '');
  const sessionRow = element('div', 'projects-session-row');
  sessionRow.append(sessions);
  const id = project.codexSessionId;
  if (id) {
    const label = locale() === 'en' ? 'Open in Codex' : '打开 Codex 会话';
    const button = element('button', 'projects-link-button', label);
    button.type = 'button';
    button.dataset.sessionId = id;
    button.setAttribute('aria-label', label + ' · ' + title.textContent);
    button.title = locale() === 'en'
      ? 'Opens the Codex session waiting for input, then an active session, then the latest one.'
      : '优先打开等回答的 Codex 会话，其次是工作中的会话，最后是最近的会话。';
    button.addEventListener('click', () => openThread(id, button));
    sessionRow.append(button);
  }
  card.append(sessionRow);
  const footer = element('div', 'projects-card-footer');
  footer.append(element('span', 'projects-last-event', project.lastEventLabel || t('暂无状态事件')));
  const time = element('time', 'projects-time', formatTime(project.lastEventAt, true));
  if (project.lastEventAt) time.dateTime = project.lastEventAt;
  footer.append(time);
  card.append(footer);
  return card;
}

/** A separate tray window; project monitoring stays in the main process. */
export async function setupProjectsView(): Promise<void> {
  document.body.dataset.view = 'projects';
  document.querySelector('#pet-view')?.setAttribute('hidden', '');
  document.querySelector('#settings-view')?.setAttribute('hidden', '');
  const bootstrap = await window.petBridge.getBootstrap();
  setLocale(resolveLocale(bootstrap.preferences.language,bootstrap.systemLocale));
  document.title = t('当前项目') + ' · Deskfolk';
  mountTitleBar(t('当前项目'));

  const main = element('main', 'projects-page');
  const header = element('header', 'projects-header');
  const heading = element('div', 'projects-heading');
  heading.append(
    element('p', 'projects-eyebrow', 'DESKFOLK'),
    copy('h1', 'projects-title', '当前项目'),
    copy('p', 'projects-intro', '看看小睦正在陪你做些什么。'),
  );
  const actions = element('div', 'projects-header-actions');
  const refresh = copy('button', 'projects-button', '刷新');
  refresh.type = 'button';
  const openCodex = copy('button', 'projects-button projects-button-primary', '打开 Codex');
  openCodex.type = 'button';
  const openDsh = copy('button', 'projects-button projects-button-primary', '打开 DeepSeek Harness');
  openDsh.type = 'button';
  actions.append(refresh, openCodex, openDsh);
  header.append(heading, actions);

  const status = element('p', 'projects-operation-status', t('正在读取项目状态……'));
  status.setAttribute('role', 'status');
  const beginOperation = createOperationStatus(status, t);
  const overview = element('section', 'projects-overview');
  overview.dataset.i18nAria='项目概况';overview.setAttribute('aria-label',t('项目概况'));
  const working = metric('正在工作的项目');
  const pending = metric('待处理提醒');
  pending.card.classList.add('projects-pending');
  const total = metric('已发现的项目');
  overview.append(working.card, pending.card, total.card);
  const recap = dailyRecap();
  const signals = codexActivity();
  const harness = element('section', 'projects-harness-activity');
  const children = element('span', '');
  harness.hidden = true;
  harness.append(element('h2', 'projects-section-title', 'DeepSeek Harness'), children);

  const projectsSection = element('section', 'projects-section');
  const projectHeading = element('div', 'projects-section-heading');
  const resultCount = element('span', 'projects-section-note');
  resultCount.setAttribute('role', 'status');
  projectHeading.append(
    copy('h2', 'projects-section-title', '项目状态'),
    resultCount,
  );
  const toolbar = element('div', 'projects-toolbar');
  const filters = element('div', 'projects-filters');
  filters.setAttribute('role', 'group');
  filters.dataset.i18nAria = '筛选项目';
  filters.setAttribute('aria-label', t('筛选项目'));
  const searchBox = element('div', 'projects-search-box');
  const search = element('input', 'projects-search');
  search.type = 'search';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.setAttribute('aria-keyshortcuts', 'Control+f');
  const hint = element('kbd', 'projects-search-hint', 'Ctrl F');
  hint.setAttribute('aria-hidden', 'true');
  searchBox.append(search, hint);
  toolbar.append(filters, searchBox);
  const projectList = element('div', 'projects-list');
  projectList.dataset.i18nAria='当前项目列表';projectList.setAttribute('aria-label',t('当前项目列表'));
  projectsSection.append(projectHeading, toolbar, projectList);

  const monitoring = element('section', 'projects-monitor');
  const monitorHeading = element('div', 'projects-section-heading');
  const monitorState = copy('span', 'projects-monitor-state', '正在读取');
  monitorState.dataset.state = 'starting';
  monitorHeading.append(copy('h2', 'projects-section-title', 'Codex 日志监控'), monitorState);
  const monitorDetails = element('dl', 'projects-monitor-details');
  const monitorRows = new Map<string, HTMLElement>();
  for (const label of ['本地通知', '最后检查', '最近有效事件', '已发现会话', '等待扫描']) {
    const row = element('div', 'projects-monitor-row');
    const value = element('dd', 'projects-monitor-value', '—');
    row.append(copy('dt', 'projects-monitor-label', label), value);
    monitorDetails.append(row);
    monitorRows.set(label, value);
  }
  const approvalNote = element('p', 'projects-monitor-note');
  monitoring.append(monitorHeading, monitorDetails, approvalNote);

  const eventsSection = element('section', 'projects-section');
  eventsSection.append(copy('h2', 'projects-section-title', '最近有效事件'));
  const eventList = element('ol', 'projects-events');
  eventsSection.append(eventList);

  const footer = element('footer', 'projects-footer');
  const snapshot = copy('span', 'projects-snapshot', '尚未收到项目状态');
  const settings = copy('button', 'projects-link-button', '通知设置');
  settings.type = 'button';
  settings.addEventListener('click', () => window.petBridge.openSettings());
  footer.append(snapshot, settings);
  main.append(header, status, overview, recap.section, signals.section, harness, projectsSection, monitoring, eventsSection, footer);
  document.body.append(main);

  let lastSnapshotTime = -Infinity;
  let projectSignature: string | undefined;
  let eventSignature: string | undefined;
  let hasSnapshot = false;
  let disposed = false;
  const setCodexBusy = (busy: boolean) => {
    openCodex.disabled = busy;
    for (const button of projectList.querySelectorAll<HTMLButtonElement>('button[data-session-id]')) button.disabled = busy;
  };

  const openCodexWindow = async (id: string | undefined, button: HTMLButtonElement) => {
    if (openCodex.disabled || disposed) return;
    setCodexBusy(true);
    button.disabled = true;
    const feedback = beginOperation('正在打开 Codex……');
    try {
      const result = await window.petBridge.openCodex(id);
      if (disposed) return;
      if (id && (!result.ok || !result.targeted)) {
        const en = locale() === 'en';
        const message = result.ok
          ? (en ? 'Codex opened. Select the session manually.' : '已打开 Codex，请手动选择会话。')
          : (en ? 'Could not open this session. Refresh and try again.' : '无法打开此会话，请刷新后重试。');
        feedback(message);
      } else {
        feedback(result.ok ? '' : '没有找到 Codex 窗口，请先启动 Codex。');
      }
    } catch {
      if (!disposed) feedback('暂时无法打开 Codex。请在任务栏中打开。');
    } finally {
      if (!disposed) {
        setCodexBusy(false);
        button.disabled = false;
      }
    }
  };

  // Keep the controls mounted while new snapshots arrive, including during IME input.
  let filter: ProjectFilter = 'all';
  let ordered: DashboardProject[] = [];
  const labels = {all: '全部', pending: '待处理', working: '工作中', issues: '异常'};
  const buttons = new Map<ProjectFilter, HTMLButtonElement>();
  for (const key of Object.keys(labels) as ProjectFilter[]) {
    const button = copy('button', 'projects-filter', labels[key]);
    button.type = 'button';
    button.dataset.filter = key;
    button.addEventListener('click', () => {
      filter = key;
      renderCards();
    });
    buttons.set(key, button);
    filters.append(button);
  }
  const renderCards = () => {
    const active = document.activeElement;
    const focused = active instanceof HTMLButtonElement && projectList.contains(active) && active.dataset.sessionId
      ? {project: active.closest<HTMLElement>('.projects-card')?.dataset.projectKey, session: active.dataset.sessionId}
      : undefined;
    for (const [key, button] of buttons) button.setAttribute('aria-pressed', String(key === filter));
    const shown = filterProjects(ordered, filter, search.value);
    const filtered = filter !== 'all' || !!search.value.trim();
    setText(resultCount, filtered
      ? t('显示 {count} / {total} 个项目', {count: shown.length, total: ordered.length})
      : t('同一项目的会话合并显示'));
    const fragment = document.createDocumentFragment();
    for (const project of shown) {
      const card = projectCard(project, openCodexWindow);
      const button = card.querySelector<HTMLButtonElement>('button[data-session-id]');
      if (button) button.disabled = openCodex.disabled;
      fragment.append(card);
    }
    if (!shown.length) {
      const empty = element('div', 'projects-empty');
      if (filtered) {
        const reset = copy('button', 'projects-link-button projects-reset', '清除筛选');
        reset.type = 'button';
        reset.addEventListener('click', () => {
          filter = 'all';
          search.value = '';
          renderCards();
          search.focus();
        });
        empty.append(copy('strong', '', '没有符合条件的项目'), reset);
      } else {
        empty.append(copy('strong', '', '还没有可显示的项目'),
          copy('p', '', '在已接入的 Agent 中开始或继续任务后，这里会更新。'));
      }
      fragment.append(empty);
    }
    projectList.replaceChildren(fragment);
    if (focused) {
      const replacement = [...projectList.querySelectorAll<HTMLButtonElement>('button[data-session-id]')].find(button =>
        button.dataset.sessionId === focused.session && button.closest<HTMLElement>('.projects-card')?.dataset.projectKey === focused.project);
      replacement?.focus({preventScroll: true});
    }
  };
  search.addEventListener('input', renderCards);
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.shiftKey || !event.ctrlKey || event.key.toLowerCase() !== 'f') return;
    event.preventDefault();
    search.focus();
    search.select();
  });
  const localizeFilters = () => {
    search.placeholder = t('搜索项目名或路径');
    search.setAttribute('aria-label', search.placeholder);
    buttons.get('issues')!.title = t('失败或额度耗尽的项目');
  };
  localizeFilters();
  const render = (data: ProjectDashboardData) => {
    if (disposed) return;
    const incomingTime = Date.parse(data.capturedAt);
    if (Number.isFinite(incomingTime) && incomingTime < lastSnapshotTime) return;
    if (Number.isFinite(incomingTime)) lastSnapshotTime = incomingTime;
    const languageChanged = setLocale(data.locale ?? locale());
    if (languageChanged) {
      document.title = t('当前项目') + ' · Deskfolk';
      mountTitleBar(t('当前项目'));
      localizeFilters();
      projectSignature = undefined;
      eventSignature = undefined;
    }
    hasSnapshot = true;
    openCodex.hidden = !['all','codex'].includes(data.preferences.followAgent);
    openDsh.hidden = !['all','deepseek'].includes(data.preferences.followAgent);
    monitoring.hidden = openCodex.hidden;
    main.setAttribute('aria-busy', 'false');
    setText(working.number, String(data.workingProjectCount));
    setText(pending.number, String(data.pendingRequestCount));
    setText(total.number, String(data.projects.length));
    recap.render(data.recap);
    signals.render(data.codexSignals);
    harness.hidden = !data.deepSeekSubagentCount;
    if (data.deepSeekSubagentCount) setText(children, subagentLabel(data.deepSeekSubagentCount));
    pending.card.dataset.active = String(data.pendingRequestCount > 0);
    working.card.dataset.active = String(data.workingProjectCount > 0);

    const nextProjectSignature = JSON.stringify(data.projects);
    if (nextProjectSignature !== projectSignature) {
      projectSignature = nextProjectSignature;
      ordered = [...data.projects].sort((a, b) =>
        STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.name.localeCompare(b.name, locale()),
      );
      renderCards();
    }

    setText(monitorState, t(MONITOR_LABELS[data.monitor.state]));
    monitorState.dataset.state = data.monitor.state;
    setText(monitorRows.get('本地通知')!, data.bridgeReady ? t('已连接') : t('未连接'));
    setText(monitorRows.get('最后检查')!, formatTime(data.monitor.lastPollAt, true));
    setText(monitorRows.get('最近有效事件')!, formatTime(data.monitor.lastEventAt, true));
    setText(monitorRows.get('已发现会话')!, String(data.monitor.observedSessions));
    setText(monitorRows.get('等待扫描')!, String(data.monitor.discoveryPending));
    setText(approvalNote, t('问题与权限请求请回到对应 Agent 的原生窗口处理。'));

    const nextEventSignature = JSON.stringify(data.recentEvents);
    if (nextEventSignature !== eventSignature) {
      eventSignature = nextEventSignature;
      const fragment = document.createDocumentFragment();
      for (const event of data.recentEvents) {
        const row = element('li', 'projects-event');
        const content = element('div', 'projects-event-content');
        content.append(element('span', 'projects-event-label', event.label));
        if (event.project) content.append(element('span', 'projects-event-project', event.project));
        const time = element('time', 'projects-time', formatTime(event.createdAt, true));
        time.dateTime = event.createdAt;
        row.append(content, time);
        fragment.append(row);
      }
      if (!data.recentEvents.length) fragment.append(copy('li', 'projects-event-empty', '还没有有效事件。'));
      eventList.replaceChildren(fragment);
    }
    setText(snapshot, t('更新于 {time}', {time: formatTime(data.capturedAt)}));
  };

  const load = async () => {
    if (disposed || refresh.disabled) return;
    refresh.disabled = true;
    refresh.textContent = t('读取中…');
    const feedback = beginOperation(hasSnapshot ? '' : '正在读取项目状态……');
    if (!hasSnapshot) main.setAttribute('aria-busy', 'true');
    try {
      render(await window.petBridge.getProjects());
      if (!disposed) feedback('');
    } catch {
      if (!disposed) feedback('项目状态暂时无法读取。可以稍后刷新。');
    } finally {
      if (!disposed) {
        main.setAttribute('aria-busy', 'false');
        refresh.disabled = false;
        refresh.textContent = t('刷新');
      }
    }
  };

  refresh.addEventListener('click', () => { void load(); });
  openCodex.addEventListener('click', () => { void openCodexWindow(undefined, openCodex); });
  openDsh.addEventListener('click', async () => {
    if (openDsh.disabled || disposed) return;
    openDsh.disabled = true;
    const feedback = beginOperation('正在打开 DeepSeek Harness……');
    try {
      const result = await window.petBridge.openDsh();
      if (!disposed) feedback(result.ok ? '' : '没有找到 DeepSeek Harness 窗口，请先启动它。');
    } catch {
      if (!disposed) feedback('暂时无法打开 DeepSeek Harness。请在任务栏中打开。');
    } finally {
      if (!disposed) openDsh.disabled = false;
    }
  });

  // Subscribe before requesting the snapshot so no state change is lost during startup.
  const unsubscribe = window.petBridge.onProjects(render);
  window.addEventListener('pagehide', () => {
    disposed = true;
    unsubscribe();
  }, { once: true });
  await load();
}
