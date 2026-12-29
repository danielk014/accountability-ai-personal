import React, { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/api/supabaseClient'
import { storageLevel, validExport } from '@/lib/recovery'

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw error
  return data
}

function useStatus(userId) {
  return useQuery({
    queryKey: ['tracker-status', userId],
    queryFn: () => rpc('tracker_status'),
    enabled: Boolean(userId),
    refetchOnWindowFocus: true,
    refetchInterval: 3600000,
  })
}

export function StorageNotice({ userId }) {
  const { data } = useStatus(userId)
  const level = storageLevel(data?.bytes)
  useEffect(() => {
    if (!level) return
    const warn = level === 95 ? toast.error : toast.warning
    warn('Database at least ' + level + '% full. Export your data and review capacity in Settings.', {
      id: 'database-size', duration: level === 95 ? Infinity : 12000,
    })
    return () => { toast.dismiss('database-size') }
  }, [level])
  return null
}

const control = 'min-h-11 rounded-xl bg-blue-50 text-blue-700 font-semibold px-4 text-sm disabled:opacity-50 hover:bg-blue-100'
const stamp = date => new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export default function DataProtection({ userId }) {
  const { data, isError } = useStatus(userId)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const bin = useQuery({
    queryKey: ['tracker-bin', userId],
    queryFn: () => rpc('tracker_bin'),
    enabled: open && Boolean(userId),
    staleTime: 0,
    gcTime: 0,
  })
  const outdated = !data?.scheduled || !data.latest || Date.now() - Date.parse(data.latest) > 8 * 86400000
  async function download(backup) {
    if (!window.confirm('Download an unencrypted JSON file containing private cloud data, including financial and journal entries? Keep it in a secure location.')) return
    setBusy(true)
    try {
      const file = await rpc('tracker_export', { use_backup: backup })
      if (!validExport(file, userId)) throw new Error('Invalid export')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }))
      a.download = 'tracker-' + (backup ? 'snapshot-' : 'export-') + file.taken.slice(0, 10) + '.json'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 60000)
    } catch {
      toast.error('Export failed. Check your connection and try again.')
    } finally { setBusy(false) }
  }
  async function restore(row) {
    const action = ['version', 'undo'].includes(row.kind)
      ? 'Replace the entire ' + row.label + ' group with this version? The current group will be saved for undo.'
      : 'Restore this deleted item?'
    if (!window.confirm(action + ' The app will reload. Save any open edits first.')) return
    setBusy(true)
    try {
      await rpc('tracker_restore', { item: row.id })
      window.location.reload()
    } catch {
      toast.error('Could not restore. Check your connection or whether this item already exists.')
      bin.refetch()
      setBusy(false)
    }
  }
  return <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3 text-sm text-slate-600">
    <h2 className="text-lg font-bold text-slate-900">Data & recovery</h2>
    {data ? <>
      <p className={outdated ? 'text-amber-800' : 'text-emerald-700'}>
        {data.latest ? 'Last encrypted copy · ' + stamp(data.latest) : 'No backup found'}
        {outdated && ' · Check backup schedule'}
      </p>
      <p>Sunday snapshots stay in this project for eight weeks. Download a separate copy for protection if you lose project access.</p>
      <div className={storageLevel(data.bytes) ? 'text-amber-800' : ''}>
        Database estimate · {(data.bytes / 1000000).toFixed(1)} of 500 MB
        <progress className="block w-full h-2 mt-2 accent-blue-600" value={data.bytes} max={500000000} />
      </div>
    </> : <p>{isError ? 'Backup status unavailable. Check your connection.' : 'Checking backup status…'}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={control} disabled={busy || !userId} onClick={() => download(false)}>Export cloud data</button>
      {data?.latest && <button className={control} disabled={busy} onClick={() => download(true)}>Download last backup</button>}
    </div>
    <p className="text-xs">Exports include synced records and saved groups. Unsynced device changes are excluded.</p>
    <button className={control} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Open'} recycle bin & versions</button>
    {open && <div>
      <p>Available for 30 days. A group version restores the whole list, including other entries from that time.</p>
      {bin.isError ? <button className={control} onClick={() => bin.refetch()}>Couldn’t load. Retry</button>
        : !bin.data ? <p>Loading…</p> : !bin.data.length ? <p>No items to recover yet.</p>
        : <ul className="max-h-80 overflow-y-auto divide-y overscroll-contain">
          {bin.data.map(row => <li key={row.id} className="flex items-center gap-2 py-3">
            <div className="min-w-0 flex-1 break-words">
              <strong>{row.title || row.label}</strong>
              <p className="text-xs">{row.title && row.label + ' · '}{row.kind} · {stamp(row.saved)}</p>
            </div>
            <button disabled={busy} className={control} onClick={() => restore(row)}>Restore</button>
          </li>)}
        </ul>}
    </div>}
  </section>
}
