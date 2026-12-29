import test from 'node:test'
import assert from 'node:assert/strict'
import claude from '../api/claude.js'
import coach from '../api/coach.js'

test('AI routes require an active app session before sending messages', async t => {
  const calls = []
  process.env.VITE_SUPABASE_URL = 'https://test.invalid'
  process.env.VITE_SUPABASE_ANON_KEY = 'fixture'
  let valid = false
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push(String(url))
    if (String(url).startsWith('https://test.invalid/')) {
      assert.equal(opts.headers.authorization, 'Bearer fixture')
      return Response.json(valid ? {id:'test',role:'authenticated'} : {}, {status: valid ? 200 : 401})
    }
    assert.equal(opts.headers.authorization, undefined)
    return Response.json({ content: [] })
  })
  const req = {method:'POST',headers:{},body:{model:'claude-sonnet-5',messages:[{role:'user',content:'test'}],max_tokens:100}}
  const res = {setHeader(){},status(code){this.code=code;return this},json(){}}
  for (const route of [claude,coach]) {
    await route(req,res)
    assert.equal(res.code,401)
  }
  assert.equal(calls.length,0)
  req.headers.authorization='Bearer fixture'
  await claude(req,res)
  assert.equal(res.code,401)
  assert.equal(calls.length,1)
  valid = true
  await claude(req,res)
  assert.equal(res.code,200)
  assert.equal(calls.length,3)
})
