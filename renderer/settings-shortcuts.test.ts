import assert from 'node:assert/strict';
import test from 'node:test';
import {translate, type AppLocale} from '../shared/i18n.ts';
import {createShortcutOpener} from './settings-shortcuts.ts';

function fixture(openCodex: () => Promise<{ok: boolean}>, openDsh = async () => ({ok: true})) {
  let language: AppLocale = 'zh-CN';
  const status = {textContent: '', dataset: {} as DOMStringMap};
  const open = createShortcutOpener({openCodex, openDsh}, status, message => translate(language, message));
  return {open, status, codex: {disabled: false}, dsh: {disabled: false}, english() { language = 'en'; }};
}

test('settings shortcuts report failure, suppress duplicate clicks and clear feedback on retry', async () => {
  let calls = 0;
  const {open, status, codex} = fixture(async () => ({ok: ++calls > 1}));
  const first = open('codex', codex);
  assert.equal(codex.disabled, true);
  assert.equal(status.textContent, '正在打开 Codex……');
  await Promise.all([first, open('codex', codex)]);
  assert.equal(calls, 1);
  assert.equal(codex.disabled, false);
  assert.equal(status.textContent, '暂时无法打开 Codex。请在任务栏中打开。');
  assert.equal(status.dataset.i18n, status.textContent);
  await open('codex', codex);
  assert.equal(status.textContent, '');
  assert.equal(status.dataset.i18n, undefined);
  assert.equal(codex.disabled, false);
});

test('a rejected shortcut uses the current language and keeps its translation key', async () => {
  const {open, status, dsh, english} = fixture(async () => ({ok: true}), async () => { throw Error('IPC'); });
  const pending = open('dsh', dsh);
  assert.equal(status.textContent, '正在打开 DeepSeek Harness……');
  english();
  await pending;
  assert.equal(status.textContent, 'Could not open DeepSeek Harness. Open it from the taskbar.');
  assert.equal(status.dataset.i18n, '暂时无法打开 DeepSeek Harness。请在任务栏中打开。');
  assert.equal(dsh.disabled, false);
});

test('a slow response cannot overwrite feedback for a newer shortcut', async () => {
  let finish!: (value: {ok: boolean}) => void;
  const {open, status, codex, dsh} = fixture(() => new Promise(resolve => { finish = resolve; }), async () => ({ok: false}));
  const first = open('codex', codex);
  await open('dsh', dsh);
  finish({ok: true});
  await first;
  assert.equal(status.textContent, '暂时无法打开 DeepSeek Harness。请在任务栏中打开。');
  assert.equal(codex.disabled, false);
  assert.equal(dsh.disabled, false);
});
