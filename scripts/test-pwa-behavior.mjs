import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { buildServiceWorker } from './pwa-worker.mjs';

test('新版激活只删除同一部署旧缓存，导航使用已缓存版本', async () => {
  const events = {}, removed = [];
  const prefix = 'job-path-planner:' + encodeURIComponent('https://example.test/learn/') + ':';
  const cache = { match: async () => ({ version: '当前壳' }) };
  vm.runInNewContext(buildServiceWorker('v2'), {
    URL, self: { registration: { scope: 'https://example.test/learn/' }, location: { origin: 'https://example.test' },
      addEventListener: (type, handler) => { events[type] = handler; }, clients: { claim: async () => {} } },
    caches: { keys: async () => ['other-app', prefix+'v1', 'job-path-planner:'+encodeURIComponent('https://example.test/other/')+':v1'],
      delete: async key => { removed.push(key); }, open: async () => cache },
    fetch: async () => { throw Error('不应联网获取新版壳'); },
  });
  let work;
  events.activate({ waitUntil: promise => { work = promise; } }); await work;
  assert.deepEqual(removed, [prefix+'v1']);
  events.fetch({ request: { method: 'GET', url: 'https://example.test/learn/', mode: 'navigate' },
    respondWith: promise => { work = promise; } });
  assert.equal((await work).version, '当前壳');
});
