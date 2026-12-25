import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_DROP_ITEMS, requestFileDraft } from './file-drop.ts';

test('a path draft only hands off the exact text the user has reviewed', async () => {
  const files = ['D:\\代码\\hello # & copy=1.txt', 'C:\\New Project\\100%+⭐.md'];
  const seen: string[] = [];
  const result = await requestFileDraft(files, async text => {
    seen.push(text);
    files[0] = 'C:\\other.md';
    return true;
  }, async text => { seen.push(text); return {ok: true}; });
  assert.equal(result, 'requested');
  assert.equal(seen[0], 'D:\\代码\\hello # & copy=1.txt\nC:\\New Project\\100%+⭐.md');
  assert.deepEqual(seen, [seen[0], seen[0]]);
});

test('cancelling or losing the confirmation dialog cannot open a draft', async () => {
  let calls = 0;
  const open = async () => { calls++; return {ok: true}; };
  const files = ['C:\\test.md'];
  assert.equal(await requestFileDraft(files, async () => false, open), 'cancelled');
  assert.equal(await requestFileDraft(files, async () => { throw Error(); }, open), 'unavailable');
  assert.equal(calls, 0);
});

test('the entire batch is rejected for non-local, malformed, deceptive or oversized paths', async () => {
  let calls = 0;
  const review = async () => { calls++; return true; };
  const open = async () => { calls++; return {ok: true}; };
  for (const input of [null, [], 'D:\\test', [null], [1], [''], ['.\\test'], ['C:relative'],
    ['codex://new?prompt=bad'], ['file:///C:/bad'], ['\\\\server\\share'], ['\\\\?\\C:\\name'],
    ['D:\\test.md', 'C:\\line\nbreak'], ['D:\\abc\u202Etxt'], ['D:\\bad:stream']]) {
    assert.equal(await requestFileDraft(input, review, open), 'invalid');
  }
  assert.equal(await requestFileDraft(Array(MAX_DROP_ITEMS+1).fill('D:\\test'), review, open), 'too-many');
  assert.equal(await requestFileDraft(['D:\\' + 'x'.repeat(901)], review, open), 'too-long');
  assert.equal(await requestFileDraft(Array(8).fill('D:\\' + '路'.repeat(120)), review, open), 'too-long');
  assert.equal(calls, 0);
});

test('failed launch is distinct from a requested draft and does not leak paths or errors', async () => {
  const files = ['D:\\example.md'];
  assert.equal(await requestFileDraft(files, async () => true, async () => ({ok: false})), 'unavailable');
  assert.equal(await requestFileDraft(files, async () => true, async () => { throw Error(files[0]); }), 'unavailable');
});
