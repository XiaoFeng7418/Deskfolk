import assert from 'node:assert/strict';
import test from 'node:test';
import {filterProjects} from './project-filter.ts';

const projects = [
  {name: '文档', path: 'D:\\Work\\Docs', state: 'approval', workingSessionCount: 0},
  {name: 'DeskFolk', path: 'D:/Work/Pet', state: 'asking', workingSessionCount: 1},
  {name: 'Website', state: 'working', workingSessionCount: 2},
  {name: 'Docs [old]', state: 'completed', workingSessionCount: 0},
  {name: 'Offline', state: 'failed', workingSessionCount: 0},
  {name: 'Meter', state: 'quota_exhausted', workingSessionCount: 0},
] as const;

test('the default filter keeps all projects in dashboard order', () => {
  assert.deepEqual(filterProjects(projects, 'all', '   '), projects);
});

test('a project can have both pending input and another working session', () => {
  assert.deepEqual(filterProjects(projects, 'pending', ''), [projects[0], projects[1]]);
  assert.deepEqual(filterProjects(projects, 'working', ''), [projects[1], projects[2]]);
});

test('only failures and exhausted quotas appear under issues', () => {
  assert.deepEqual(filterProjects(projects, 'issues', ''), [projects[4], projects[5]]);
});

test('search matches names and Windows paths literally, regardless of case and slash direction', () => {
  assert.deepEqual(filterProjects(projects, 'all', ' d:/WORK/doc '), [projects[0]]);
  assert.deepEqual(filterProjects(projects, 'all', 'work\\pet'), [projects[1]]);
  assert.deepEqual(filterProjects(projects, 'all', '文档'), [projects[0]]);
  assert.deepEqual(filterProjects(projects, 'all', '['), [projects[3]]);
  assert.deepEqual(filterProjects(projects, 'all', 'undefined'), []);
});

test('search narrows the selected state without changing the full list', () => {
  assert.deepEqual(filterProjects(projects, 'working', 'deskfolk'), [projects[1]]);
  assert.deepEqual(filterProjects(projects, 'pending', 'website'), []);
  assert.deepEqual(filterProjects(projects, 'all', 'website'), [projects[2]]);
});
