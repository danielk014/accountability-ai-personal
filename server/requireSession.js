// Verify each bearer token with the same project that the web client uses.
export async function requireSession(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  const authorization = req.headers?.authorization
  if (!/^Bearer [^\s]+$/i.test(authorization || '')) {
    res.status(401).json({ error: 'Sign in required' })
    return false
  }
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
  const apikey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY
  try {
    if (!apikey || !url?.startsWith('https://')) throw new Error()
    const result = await fetch(new URL('/auth/v1/user', url), {
      headers: { authorization, apikey }, redirect: 'error', signal: AbortSignal.timeout(8000)
    })
    if (result.status >= 500) throw new Error()
    if (result.ok) {
      const user = await result.json()
      if (user.id && !user.is_anonymous && user.role === 'authenticated') return true
    }
    res.status(401).json({ error: 'Please sign in again' })
  } catch {
    res.status(503).json({ error: 'Session verification unavailable' })
  }
  return false
}
