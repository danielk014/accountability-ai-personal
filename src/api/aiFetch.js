import { supabase } from './supabaseClient'

export async function aiFetch(path, options) {
  if (!['/api/coach', '/api/claude'].includes(path)) throw new Error('Unknown AI endpoint')
  const { data: { session }, error } = await supabase.auth.getSession()
  if (error || !session?.access_token) throw new Error('Please sign in again')
  const headers = new Headers(options.headers)
  headers.set('Authorization', 'Bearer ' + session.access_token)
  return fetch(path, { ...options, headers, redirect: 'error' })
}
