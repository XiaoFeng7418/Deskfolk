import type {CodexSignals as ActivitySignals, ToolGesture} from '../shared/types';

export interface CodexSignals extends ActivitySignals {
  tool: ToolGesture | null;
}

// A completed item is evidence of recent activity, not a durable running state.
// The observer polls every 750 ms, including while no bytes are appended.
const HOLD_MS = 2400;
const COMPACTION_MS = 4000;
const identifier = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 256;

/** Only a parent turn owns a signal tracker. Never emit an extra work event for
 * a child, or retain commands, file names, reasoning or any tool output. */
export class CodexTurnSignals {
  private children = new Set<string>();
  private activityIds = new Set<string>();
  private followups = new Set<string>();
  private calls = new Map<string, ToolGesture>();
  private gesture?: {tool: ToolGesture; at: number};
  private thoughtAt?: number;
  private compaction?: {timestamp: string; at: number};

  get hasPendingTools() { return this.calls.size > 0; }

  observe(record: any, replayed: boolean, now = Date.now()) {
    const p = record.payload;
    if (!p) return;
    if (record.type === 'response_item') {
      if (p.type === 'function_call' || p.type === 'custom_tool_call') {
        if (!identifier(p.call_id) || typeof p.name !== 'string') return;
        // The same Interacted event is used for a message to an idle agent and
        // for an actual new task. Only the latter can restart a completed child.
        if ((!p.namespace || p.namespace === 'collaboration') && /^(?:collaboration(?:\.|__))?followup_task$/.test(p.name)) {
          this.followups.add(p.call_id);
        }
        if (replayed || (p.namespace && p.namespace !== 'functions')) return;
        const name = p.name.replace(/^functions\./, '');
        if (name === 'apply_patch') this.calls.set(p.call_id, 'write');
        if (['exec_command', 'shell', 'shell_command', 'write_stdin'].includes(name)) this.calls.set(p.call_id, 'type');
      } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
        const tool = this.calls.get(p.call_id);
        if (tool && !replayed) this.gesture = {tool, at: now};
        this.calls.delete(p.call_id);
      } else if (!replayed && p.type === 'reasoning') this.thoughtAt = now;
      return;
    }
    if (record.type !== 'event_msg') return;
    const item = p.type === 'item_completed' ? p.item : undefined;
    if (item?.type === 'SubAgentActivity' || p.type === 'sub_agent_activity') {
      const activity = item ?? p;
      const child = activity.agent_thread_id;
      if (!identifier(child)) return;
      const eventId = activity.id ?? activity.event_id;
      if (identifier(eventId)) {
        if (this.activityIds.has(eventId)) return;
        this.activityIds.add(eventId);
      }
      const followup = this.followups.delete(eventId);
      if (activity.kind === 'started' || (activity.kind === 'interacted' && followup)) this.children.add(child);
      if (activity.kind === 'completed' || activity.kind === 'interrupted') this.children.delete(child);
      return;
    }
    if (replayed) return;
    if (item?.type === 'Reasoning' || p.type === 'agent_reasoning') this.thoughtAt = now;
    if (item?.type === 'ContextCompaction' || p.type === 'context_compacted') {
      this.compaction = {timestamp: record.timestamp, at: now};
    }
    if (item?.type === 'CommandExecution' || item?.type === 'FileChange') {
      this.calls.delete(item.id);
      if (item.status === 'completed' || item.status === 'failed') {
        this.gesture = {tool: item.type === 'CommandExecution' ? 'type' : 'write', at: now};
      }
    }
  }

  static summarize(turns: Iterable<CodexTurnSignals | undefined>, now = Date.now()): CodexSignals {
    const children = new Set<string>();
    let thinking = false;
    let latestTool: CodexTurnSignals['gesture'];
    let compacted: CodexTurnSignals['compaction'];
    for (const turn of turns) {
      if (!turn) continue;
      for (const id of turn.children) children.add(id);
      if (turn.thoughtAt !== undefined && now - turn.thoughtAt < HOLD_MS) thinking = true;
      if (turn.gesture && now - turn.gesture.at < HOLD_MS && (!latestTool || turn.gesture.at > latestTool.at)) {
        latestTool = turn.gesture;
      }
      if (turn.compaction && now - turn.compaction.at < COMPACTION_MS && (!compacted || turn.compaction.at > compacted.at)) {
        compacted = turn.compaction;
      }
    }
    return {activeSubagentCount: children.size, thinking: thinking && !latestTool,
      compactedAt: compacted?.timestamp ?? null, tool: latestTool?.tool ?? null};
  }
}
