import { dialog, ipcMain, type BrowserWindow } from 'electron';
import { requestFileDraft, type FileDropResult } from '../shared/file-drop';
import type { AppLocale } from '../shared/i18n';
import { openCodexDraft } from './codex-window';

export function registerFileDrop(pet: () => BrowserWindow | null, locale: () => AppLocale): void {
  let pending = false;
  ipcMain.handle('pet:drop-files', async (event, paths: unknown): Promise<FileDropResult> => {
    const owner = pet();
    if (pending || !owner || owner.isDestroyed() || event.sender !== owner.webContents ||
        event.senderFrame !== owner.webContents.mainFrame) return 'unavailable';
    pending = true;
    try {
      return await requestFileDraft(paths, async text => {
        const en = locale() === 'en';
        const choice = await dialog.showMessageBox(owner, {
          title: 'Deskfolk · Codex', type: 'question',
          message: en ? 'Put these paths in a new Codex draft?' : '把这些路径填入 Codex 新对话？',
          detail: text + '\n\n' + (en
            ? 'Only the path text will be included. Choose the project and send manually in Codex. No files will be attached.'
            : '仅预填路径文字，不添加附件。请在 Codex 里选择项目并手动发送。'),
          buttons: en ? ['Open draft', 'Cancel'] : ['打开草稿', '取消'],
          defaultId: 1, cancelId: 1,
        });
        return choice.response === 0 && pet() === owner && !owner.isDestroyed();
      }, openCodexDraft);
    } finally {
      pending = false;
    }
  });
}
