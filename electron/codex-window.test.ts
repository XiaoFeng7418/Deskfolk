import assert from 'node:assert/strict';
import test from 'node:test';
import {activateCodex, openCodexDraft} from './codex-window.ts';

const id='ABCDEF01-2345-6789-ABCD-0123456789AB';
const thread='codex://threads/'+id.toLowerCase();

test('opening a local thread requests only the canonical Codex deep link',async()=>{
  const requests:(string|undefined)[]=[];
  const open=async(uri?:string)=>{requests.push(uri);return true;};
  assert.deepEqual(await activateCodex(id,open),{ok:true,targeted:true});
  assert.deepEqual(await activateCodex(undefined,open),{ok:true});
  assert.deepEqual(requests,[thread,undefined]);
});

test('unavailable thread routing can focus the app but does not claim a targeted jump',async()=>{
  const requests:(string|undefined)[]=[];
  const result=await activateCodex(id,async uri=>{requests.push(uri);return !uri;});
  assert.deepEqual(result,{ok:true,targeted:false});
  assert.deepEqual(requests,[thread,undefined]);
  const failure=await activateCodex(id,async()=>false);
  assert.equal(failure.ok,false);
  assert.ok(failure.error);
});

test('malformed thread IDs cannot dispatch a link or activate a different window',async()=>{
  for(const input of [null,{},[id],123,'','invalid',id+'?host=remote',id+'/extra',id+'\n',' '+id,'codex://new?prompt=test']){
    const result=await activateCodex(input as string,async()=>assert.fail('unexpected dispatch'));
    assert.equal(result.ok,false);
  }
});

test('draft text is encoded exactly once and cannot alter the destination or auto-submit',async()=>{
  const prompt='D:\\示例文件\\one #1.txt\nD:\\A+B &path=C:%20\\two.txt';
  const directory='D:\\示例文件';
  const requests:(string|undefined)[]=[];
  const open=async(uri?:string)=>{requests.push(uri);return true;};
  assert.equal((await openCodexDraft(prompt,undefined,open)).ok,true);
  assert.equal((await openCodexDraft(prompt,directory,open)).ok,true);
  const draft='codex://new?prompt='+encodeURIComponent(prompt);
  assert.deepEqual(requests,[draft,draft+'&path='+encodeURIComponent(directory)]);
  assert.deepEqual([...new URL(requests[0]!).searchParams],[['prompt',prompt]]);
});

test('invalid, oversized and undeliverable drafts are never reported as opened',async()=>{
  const reject=async()=>assert.fail('unexpected dispatch');
  for(const prompt of ['','   ','\0','\uD800','汉'.repeat(1000),123]){
    assert.equal((await openCodexDraft(prompt as string,undefined,reject)).ok,false);
  }
  for(const path of ['relative','D:\\bad\0','D:\\bad\n',17]){
    assert.equal((await openCodexDraft('a',path as string,reject)).ok,false);
  }
  const requests:(string|undefined)[]=[];
  const result=await openCodexDraft('a',undefined,async uri=>{requests.push(uri);return false;});
  assert.deepEqual(requests,['codex://new?prompt=a']);
  assert.equal(result.ok,false);
  assert.ok(result.error);
});
