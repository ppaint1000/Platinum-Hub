'use client'

// "Why no hours?" for a day with nothing in the Hub. Picking saves at once;
// Other opens a box to type in.
import { useState } from 'react'
import { DAY_OFF, dayOffFromNote, type DayOff, type DayOffValue } from '@/lib/timesheets/dayOff'

export function DayOffPicker(p: {
  off: DayOff | null
  note: string | null
  salary: boolean
  disabled: boolean
  label: string
  onSave: (value: DayOffValue | null, text: string) => void
}) {
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState(p.off?.value === 'other' ? p.off.label : '')
  const written = p.off ? null : dayOffFromNote(p.note)
  const other = typing || p.off?.value === 'other'
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <select
        value={typing ? 'other' : p.off?.value ?? ''}
        disabled={p.disabled}
        aria-label={p.label}
        onChange={(e) => {
          const v = e.target.value as DayOffValue | ''
          if (v === 'other') return setTyping(true)
          setTyping(false)
          setText('')
          p.onSave(v || null, '')
        }}
        className={`rounded-md border bg-white px-2 py-1.5 text-sm text-black ${p.off || p.salary ? 'border-black/25' : 'border-amber-500'}`}
      >
        <option value="">{p.salary ? 'Worked (salary)' : 'Why no hours?'}</option>
        {DAY_OFF.map((d) => (
          <option key={d.value} value={d.value}>
            {d.value === p.off?.value && d.value !== 'other' ? p.off.label : d.label}
          </option>
        ))}
      </select>
      {other && (
        <>
          <input
            type="text"
            value={text}
            maxLength={200}
            autoFocus={typing}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && text.trim()) {
                setTyping(false)
                p.onSave('other', text)
              }
            }}
            placeholder="Type the reason"
            aria-label={`${p.label} - other`}
            className="min-w-0 flex-1 rounded-md border border-black/25 bg-white px-2 py-1.5 text-sm text-black"
          />
          {text.trim() !== (p.off?.value === 'other' ? p.off.label : '') && (
            <button
              disabled={p.disabled || !text.trim()}
              onClick={() => {
                setTyping(false)
                p.onSave('other', text)
              }}
              className="rounded-md bg-black px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              Save
            </button>
          )}
        </>
      )}
      {written && !typing && (
        <button disabled={p.disabled} onClick={() => p.onSave(written, '')} className="text-xs underline">
          Use “{DAY_OFF.find((d) => d.value === written)!.label}” from the timesheet
        </button>
      )}
    </span>
  )
}
