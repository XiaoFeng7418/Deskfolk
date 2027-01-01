import assert from 'node:assert/strict';
import test from 'node:test';
import {translate, type AppLocale} from '../shared/i18n.ts';
import {createOperationStatus} from './operation-status.ts';

function fixture() {
  let language: AppLocale = 'zh-CN';
  const status = {textContent: '', dataset: {} as DOMStringMap};
  const begin = createOperationStatus(status, message => translate(language, message));
  return {status, begin, english() { language = 'en'; }};
}

test('an earlier app launch cannot clear feedback from a later launch', () => {
  const {status, begin} = fixture();
  const codex = begin('正在打开 Codex……');
  const dsh = begin('正在打开 DeepSeek Harness……');
  dsh('暂时无法打开 DeepSeek Harness。请在任务栏中打开。');
  codex('');
  assert.equal(status.textContent, '暂时无法打开 DeepSeek Harness。请在任务栏中打开。');
});

test('a refresh owns feedback until a later operation begins', () => {
  const {status, begin} = fixture();
  const codex = begin('正在打开 Codex……');
  const refresh = begin('');
  refresh('项目状态暂时无法读取。可以稍后刷新。');
  codex('暂时无法打开 Codex。请在任务栏中打开。');
  assert.equal(status.textContent, '项目状态暂时无法读取。可以稍后刷新。');
  const dsh = begin('正在打开 DeepSeek Harness……');
  refresh('');
  assert.equal(status.textContent, '正在打开 DeepSeek Harness……');
  dsh('');
  assert.equal(status.textContent, '');
  assert.equal(status.dataset.i18n, undefined);
});

test('operation feedback retains its translation key and resolves in the current language', () => {
  const {status, begin, english} = fixture();
  const done = begin('正在打开 Codex……');
  assert.equal(status.dataset.i18n, '正在打开 Codex……');
  english();
  done('暂时无法打开 Codex。请在任务栏中打开。');
  assert.equal(status.textContent, 'Could not open Codex. Open it from the taskbar.');
  assert.equal(status.dataset.i18n, '暂时无法打开 Codex。请在任务栏中打开。');
});
