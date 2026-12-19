import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as catalog from '../src/data/roadmaps.js';
import { createStorageService } from '../src/services/storage.js';
import { validateGraph } from '../src/core/graph-validation.js';
import { createApplication } from '../src/core/application.js';

function fixture() {
  const values = new Map();
  let fail = false;
  const storage = { getItem: key => values.get(key) ?? null, setItem(key, value) {
    if (fail) throw Error('模拟配额不足');
    values.set(key, value);
  } };
  const service = createStorageService({ ...catalog, schemaVersion: catalog.SCHEMA_VERSION,
    contentVersion: catalog.CONTENT_VERSION, storageKey: catalog.STORAGE_KEY, validateGraph, storage });
  const loaded = service.loadState();
  const app = createApplication({ service, initial: loaded.state, coordinate: callback => callback() });
  return { app, service, storage, values, setFail: value => { fail = value; } };
}

test('提交失败不发布候选，重试保存后重载一致', async () => {
  const { app, service, setFail } = fixture();
  const before = app.snapshot();
  setFail(true);
  await assert.rejects(app.run(state => { state.settings.energy = 'high'; app.save(state); }), /配额/);
  assert.deepEqual(app.snapshot(), before);
  setFail(false);
  await app.run(state => { state.settings.energy = 'high'; app.save(state); });
  assert.equal(app.snapshot().settings.energy, 'high');
  assert.equal(service.loadState().state.settings.energy, 'high');
});

test('读取拒绝降级，损坏原文受保护且明确恢复后归档', () => {
  const { service, values } = fixture();
  values.set(catalog.STORAGE_KEY, '{损坏原文');
  const loaded = service.loadState();
  assert.equal(loaded.recoveryRaw, '{损坏原文');
  assert.throws(() => service.saveState(loaded.state), /恢复保护/);
  assert.equal(values.get(catalog.STORAGE_KEY), '{损坏原文');
  service.saveState(loaded.state, { recover: true });
  assert.equal(service.recoveryArchive(), '{损坏原文');
  const denied = createStorageService({ ...catalog, schemaVersion: catalog.SCHEMA_VERSION,
    contentVersion: catalog.CONTENT_VERSION, storageKey: catalog.STORAGE_KEY, validateGraph,
    storage: () => { throw Error('拒绝访问存储'); } });
  assert.equal(denied.loadState().state.selectedRole, 'backend');
  assert.match(denied.loadState().warning, /拒绝/);
});

test('两个页面相继或同时提交不能静默覆盖，预览后可明确合并', async () => {
  const { app, service } = fixture();
  let lock = Promise.resolve();
  const coordinate = fn => { const next = lock.then(fn); lock = next.catch(() => {}); return next; };
  const a = createApplication({ service, initial: app.snapshot(), coordinate });
  const b = createApplication({ service, initial: app.snapshot(), coordinate });
  const results = await Promise.allSettled([
    a.run(state => { state.settings.energy = 'high'; a.save(state); }),
    b.run(state => { state.settings.sessionMinutes = 30; b.save(state); }),
  ]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[1].reason.code, 'RECORD_CONFLICT');
  assert.equal(service.loadState().state.settings.energy, 'high');
  const raw = service.readRaw();
  await b.run(state => { const latest = service.validateBackup(JSON.parse(raw));
    latest.settings.sessionMinutes = 30; b.save(latest); }, { resolveRaw: raw });
  assert.equal(service.loadState().state.settings.energy, 'high');
  assert.equal(service.loadState().state.settings.sessionMinutes, 30);
  await assert.rejects(a.run(state => a.save(state)), /其他页面/);
});

test('没有可靠协调能力时保留快照并拒绝写入', async () => {
  const { app, service } = fixture();
  const isolated = createApplication({ service, initial: app.snapshot() });
  await assert.rejects(isolated.run(state => isolated.save(state)), /跨页面锁/);
  assert.equal(isolated.snapshot().selectedRole, 'backend');
});
