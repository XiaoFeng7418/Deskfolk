/** Desktop thread and project IDs share the same UUID format. */
export function isCodexSessionId(value:unknown):value is string {
  return typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
}
