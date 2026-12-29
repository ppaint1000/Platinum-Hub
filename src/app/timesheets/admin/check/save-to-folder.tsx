'use client'

// Saves the week's timesheets into a folder on this computer or the server
// (T:\Platinum Painters\1 Time Sheets), inside "Week ending DD-MM-YYYY". The
// folder is picked once per browser and remembered. Needs Chrome or Edge.
import { useEffect, useState } from 'react'
import type { WeekFile } from '@/lib/timesheets/timesheetPhotos'

type Dir = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>
}
type Picker = (o: { id: string; mode: 'readwrite' }) => Promise<Dir>
const picker = () => (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker

function store<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('hub-timesheet-folder', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('dir')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const r = fn(open.result.transaction('dir', mode).objectStore('dir'))
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    }
  })
}

export function SaveToFolder({ folder, files }: { folder: string; files: WeekFile[] }) {
  const [dir, setDir] = useState<Dir | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    store<Dir | undefined>('readonly', (s) => s.get('dir'))
      .then((d) => d && setDir(d))
      .catch(() => undefined)
  }, [])

  async function save(choose: boolean) {
    setMessage(null)
    const pick = picker()
    if (!pick) return setMessage({ ok: false, text: 'This browser can\u2019t save to a folder - open the Hub in Chrome or Edge.' })
    setBusy(true)
    try {
      let to = choose ? null : dir
      if (to && (await to.queryPermission?.({ mode: 'readwrite' })) !== 'granted' && (await to.requestPermission?.({ mode: 'readwrite' })) !== 'granted') {
        return setMessage({ ok: false, text: 'The browser wasn\u2019t allowed to save there.' })
      }
      if (!to) {
        to = await pick({ id: 'timesheets', mode: 'readwrite' })
        setDir(to)
        await store('readwrite', (s) => s.put(to, 'dir')).catch(() => undefined)
      }
      const week = await to.getDirectoryHandle(folder, { create: true })
      let saved = 0
      for (const f of files) {
        const res = await fetch(f.url)
        if (!res.ok) throw new Error(`Couldn\u2019t download ${f.name} - refresh the page and try again.`)
        const blob = await res.blob()
        const handle = await week.getFileHandle(f.name, { create: true })
        // Already there from last time.
        if ((await handle.getFile()).size === blob.size) continue
        const out = await handle.createWritable()
        await out.write(blob)
        await out.close()
        saved++
      }
      setMessage({ ok: true, text: saved ? `${saved} saved to ${to.name}\\${folder}.` : `All already in ${to.name}\\${folder}.` })
    } catch (e) {
      if ((e as Error).name === 'AbortError') return // closed the folder picker
      setMessage({ ok: false, text: (e as Error).name === 'NotFoundError' ? 'That folder can\u2019t be reached - choose it again.' : (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button onClick={() => save(false)} disabled={busy || !files.length} className="rounded-md border border-black/20 bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50">
        {busy ? 'Saving…' : dir ? `Save files to ${dir.name}` : 'Save files to the server folder…'}
      </button>
      {dir && (
        <button onClick={() => save(true)} disabled={busy} className="text-sm underline">
          Change folder
        </button>
      )}
      {message && <p className={`w-full text-sm font-semibold ${message.ok ? 'text-green-800' : 'text-red-700'}`}>{message.text}</p>}
    </>
  )
}
