/** Nothing about a drop is saved in preferences, project history or activity events. */
export type FileDropResult = 'requested' | 'cancelled' | 'invalid' | 'too-many' | 'too-long' | 'unavailable';

export const MAX_DROP_ITEMS = 8;
// Keep the entire list readable in the Windows confirmation dialog. Even at
// nine URL characters per UTF-16 unit, this fits the Codex draft link limit.
const MAX_DRAFT_LENGTH = 900;

/** Accept plain Windows paths only. Never open the items or interpret the names as URLs. */
function isLocalPath(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]:\\./i.test(value) &&
    !/[:"<>|?*\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(value.slice(2));
}

/** The exact text reviewed in the native dialog becomes the unsent draft. */
export async function requestFileDraft(
  items: unknown,
  confirm: (text: string) => Promise<boolean>,
  open: (text: string) => Promise<{ok: boolean}>,
): Promise<FileDropResult> {
  if (!Array.isArray(items) || !items.length) return 'invalid';
  if (items.length > MAX_DROP_ITEMS) return 'too-many';
  for (const item of items) {
    if (typeof item === 'string' && item.length > MAX_DRAFT_LENGTH) return 'too-long';
    if (!isLocalPath(item)) return 'invalid';
  }
  const text = items.join('\n');
  if (text.length > MAX_DRAFT_LENGTH) return 'too-long';
  try {
    if (!await confirm(text)) return 'cancelled';
    // A successful OS handoff is not evidence of an attachment or a sent message.
    return (await open(text)).ok ? 'requested' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}
