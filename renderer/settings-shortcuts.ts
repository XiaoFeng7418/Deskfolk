import type {PetBridge} from '../shared/types';

const messages = {
  codex: {opening: '正在打开 Codex……', failed: '暂时无法打开 Codex。请在任务栏中打开。'},
  dsh: {opening: '正在打开 DeepSeek Harness……', failed: '暂时无法打开 DeepSeek Harness。请在任务栏中打开。'},
};

export function createShortcutOpener(
  bridge: Pick<PetBridge, 'openCodex' | 'openDsh'>,
  status: Pick<HTMLElement, 'dataset' | 'textContent'>,
  t: (message: string) => string,
) {
  function announce(message: string) {
    if (message) status.dataset.i18n = message;
    else delete status.dataset.i18n;
    status.textContent = message ? t(message) : '';
  }

  // Both shortcuts share one live region. Only the most recent click owns it.
  let latest = 0;
  return async (app: keyof typeof messages, button: Pick<HTMLButtonElement, 'disabled'>) => {
    if (button.disabled) return;
    const request = ++latest;
    button.disabled = true;
    const {opening, failed} = messages[app];
    announce(opening);
    let ok: boolean;
    try {
      ok = (await (app === 'codex' ? bridge.openCodex() : bridge.openDsh())).ok;
    } catch {
      ok = false;
    } finally {
      button.disabled = false;
    }
    if (request === latest) announce(ok ? '' : failed);
  };
}
