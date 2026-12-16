import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/components/daytracker/storage.js', import.meta.url), 'utf8');
let serial = 0;
async function setup(t, respond = () => ({ data: [], error: null })) {
  const cache = new Map();
  globalThis.localStorage = { getItem: key => cache.get(key) ?? null, setItem: (key, value) => cache.set(key, value), removeItem: key => cache.delete(key) };
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  const calls = [];
  globalThis.__plannerMock = {
    from(table) {
      const request = { table, action: 'select', filters: {} };
      const query = {
        select(columns) { request.columns = columns; return query; },
        eq(key, value) { request.filters[key] = value; return query; },
        in() { return query; },
        upsert(row, options) { request.action = 'upsert'; request.row = row; request.options = options; return query; },
        then(resolve, reject) { calls.push(request); return Promise.resolve().then(() => respond(request)).then(resolve, reject); },
      };
      return query;
    },
    channel() { return { on() { return this; }, subscribe() { return this; } }; },
    removeChannel() {},
  };
  const code = source.replace("import { supabase } from '@/api/supabaseClient';", 'const supabase = globalThis.__plannerMock;') + `\n// isolated module ${serial++}`;
  const storage = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  t.after(() => storage.cleanupStorage());
  return { storage, calls, cache };
}

test('rapid page entries share a single migration and download', async t => {
  const { storage, calls } = await setup(t);
  const first = storage.bootstrapStorage('alice');
  assert.equal(first, storage.bootstrapStorage('alice'));
  await first;
  assert.equal(storage.isStorageReady('alice'), true);
  const migrations = () => calls.filter(call => call.table === 'user_data').length;
  assert.equal(migrations(), 1);
  await storage.bootstrapStorage('alice');
  await storage.bootstrapStorage('alice');
  assert.equal(migrations(), 1, 'warm page navigation must not migrate again');
});

test('failed initialization is retryable, never marks data ready', async t => {
  let fails = true;
  const { storage, calls } = await setup(t, () => fails ? { error: { message: 'offline' } } : { data: [], error: null });
  await assert.rejects(storage.bootstrapStorage('alice'), /offline/);
  assert.equal(storage.isStorageReady('alice'), false);
  assert.equal(calls.some(call => call.action === 'upsert'), false, 'failed reads must not trigger migration writes');
  fails = false;
  await storage.bootstrapStorage('alice');
  assert.equal(storage.isStorageReady('alice'), true);
});

test('an old in-flight response cannot update storage after logout', async t => {
  let resolvePull;
  const { storage, cache } = await setup(t, () => new Promise(resolve => { resolvePull = resolve; }));
  storage.initStorage('alice');
  const pull = storage.pullFromSupabase();
  await new Promise(resolve => setImmediate(resolve));
  storage.cleanupStorage();
  resolvePull({ data: [{ key: 'dt:notes', value: ['old account'], updated_at: '2026-12-01' }], error: null });
  await pull;
  assert.equal(cache.has('daily-tracker-notes'), false);
});

test('a newer local deletion is not resurrected by a stale server value', async t => {
  const { storage, cache } = await setup(t, () => ({ data: [{ key: 'dt:notes', value: ['deleted note'], updated_at: '2026-12-01' }], error: null }));
  storage.initStorage('alice');
  cache.set('daily-tracker-notes', '[]');
  cache.set('daily-tracker-sync-timestamps', JSON.stringify({ 'dt:notes': '2026-12-02' }));
  await storage.pullFromSupabase();
  assert.equal(cache.get('daily-tracker-notes'), '[]');
});

test('legacy rows cannot overwrite data just migrated from this device', async t => {
  const { storage, cache, calls } = await setup(t, request => ({ data: request.table === 'user_data' ? [{ data_type: 'notes', data: ['old'], updated_at: '2020-01-01' }] : [], error: null }));
  cache.set('daily-tracker-notes', JSON.stringify(['current']));
  storage.initStorage('alice');
  await storage.migrateLocalToSupabase();
  const writes = calls.filter(call => call.action === 'upsert');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].row.value, ['current']);
  assert.equal(writes[0].options.ignoreDuplicates, true);
});

test('pending debounced writes cannot move to another signed-in account', async t => {
  const { storage, calls } = await setup(t);
  storage.initStorage('alice');
  storage.saveLogs({ today: { planned: 'test' } });
  storage.cleanupStorage();
  storage.initStorage('bob');
  await new Promise(resolve => setTimeout(resolve, 550));
  assert.equal(calls.some(call => call.action === 'upsert'), false);
});

test('background retry uploads a newer empty collection after an offline deletion', async t => {
  const { storage, cache, calls } = await setup(t, () => ({ data: [{ key: 'dt:notes', updated_at: '2026-12-01' }], error: null }));
  storage.initStorage('alice');
  cache.set('daily-tracker-notes', '[]');
  cache.set('daily-tracker-sync-timestamps', JSON.stringify({ 'dt:notes': '2026-12-02' }));
  await storage.pushAllToSupabase();
  const writes = calls.filter(call => call.action === 'upsert');
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].row.value, []);
  assert.equal(writes[0].row.user_id, 'alice');
});
