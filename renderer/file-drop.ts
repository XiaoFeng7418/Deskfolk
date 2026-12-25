import { MAX_DROP_ITEMS, type FileDropResult } from '../shared/file-drop';
import { locale } from './i18n';
import './file-drop.css';

const labels: Record<FileDropResult | 'preview', [string, string]> = {
  preview: ['松开后确认路径 · Codex', 'Drop to review paths · Codex'],
  requested: ['请在 Codex 检查草稿', 'Check the draft in Codex'],
  cancelled: ['已取消', 'Cancelled'],
  invalid: ['请拖入本地文件', 'Drop local files only'],
  'too-many': [`每次最多拖入 ${MAX_DROP_ITEMS} 项`, `Drop up to ${MAX_DROP_ITEMS} items at a time`],
  'too-long': ['路径过长，请分批拖入', 'Paths too long. Try a smaller batch.'],
  unavailable: ['无法打开 Codex 草稿', 'Couldn’t open the Codex draft'],
};

/** Keep drop feedback independent of active agent reminders and their timers. */
export function setupFileDrop(hit: (x: number, y: number) => boolean): void {
  const root = document.querySelector<HTMLElement>('#pet-root')!;
  const hint = document.createElement('div');
  hint.className = 'file-drop-hint';
  hint.setAttribute('role', 'status');
  hint.hidden = true;
  root.append(hint);
  let pending = false, timer = 0;
  function show(state: keyof typeof labels) {
    window.clearTimeout(timer);
    hint.textContent = labels[state][locale() === 'en' ? 1 : 0];
    hint.hidden = false;
    if (state !== 'preview') timer = window.setTimeout(() => { hint.hidden = true; }, 3200);
  }
  function preview(ready: boolean) {
    if (root.classList.contains('file-drop-ready') === ready) return;
    root.classList.toggle('file-drop-ready', ready);
    if (ready) show('preview');
    else hint.hidden = true;
  }
  const accepts = (event: DragEvent) => !pending && event.dataTransfer?.types.includes('Files') &&
    hit(event.clientX, event.clientY);
  const over = (event: DragEvent) => {
    // Reject browser navigation even when the cursor is over a transparent pixel.
    event.preventDefault();
    const ready = Boolean(accepts(event));
    if (event.dataTransfer) event.dataTransfer.dropEffect = ready ? 'copy' : 'none';
    preview(ready);
  };
  document.addEventListener('dragenter', over);
  document.addEventListener('dragover', over);
  document.addEventListener('dragleave', event => { if (!event.relatedTarget) preview(false); });
  document.addEventListener('dragend', () => preview(false));
  document.addEventListener('drop', async event => {
    event.preventDefault();
    preview(false);
    if (!accepts(event) || !event.dataTransfer) return;
    const files = event.dataTransfer.files;
    if (files.length > MAX_DROP_ITEMS) return show('too-many');
    pending = true;
    try {
      show(await window.petBridge.dropFiles(Array.from(files)));
    } catch {
      show('unavailable');
    } finally {
      pending = false;
    }
  });
}
