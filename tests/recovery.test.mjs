import test from 'node:test'
import assert from 'node:assert/strict'
import { storageLevel, validExport, collectRecords } from '../src/lib/recovery.js'

test('capacity thresholds use the free plan quota', () => {
  for (const [mb, expected] of [[349,0],[350,70],[425,85],[475,95],[501,95]]) {
    assert.equal(storageLevel(mb * 1e6), expected)
  }
})
test('reject incomplete and mixed-owner exports', () => {
  const data = { version: 1, user_id: 'a', user_entities: [], user_kv: [{user_id:'a'}] }
  assert.ok(validExport(data, 'a'))
  assert.ok(!validExport(data, 'b'))
  assert.ok(!validExport({...data,user_kv:null}, 'a'))
  assert.ok(!validExport({...data,user_entities:[{user_id:'b'}]}, 'a'))
})
test('fetch past 1000 records and reject partial results on error', async () => {
  const rows = Array.from({length: 1050}, (_,id) => ({id}))
  const fetch = async (after = -1) => ({data: rows.slice(after+1,after+501)})
  assert.deepEqual(await collectRecords(fetch), rows)
  await assert.rejects(collectRecords(after => after === undefined ? fetch() : {error: new Error('offline')}), /offline/)
})
