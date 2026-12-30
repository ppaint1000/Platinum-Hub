'use client'

// "Why no hours?" for a day with nothing in the Hub. A comment saying why is
// always needed; it saves with the Save button (or Enter).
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
  const [value, setValue] = useState<DayOffValue | ''>(p.off?.value ?? '')
  const [text, setText] = useState(p.off?.comment ?? '')
  const written = p.off || value ? null : dayOffFromNote(p.note)
  const why = text.trim()
  const changed = value !== (p.off?.value ?? '') || why !== (p.off?.comment ?? '')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (value && why && changed) p.onSave(value, why)
      }}
      className="flex flex-wrap items-center gap-1.5"
    >
      <select
        value={value}
        disabled={p.disabled}
        aria-label={p.label}
        onChange={(e) => {
          const v = e.target.value as DayOffValue | ''
          setValue(v)
          // Back to nothing: clear what was saved.
          if (!v) {
            setText('')
            if (p.off) p.onSave(null, '')
          }
        }}
        className={`rounded-md border bg-white px-2 py-1.5 text-sm text-black ${value || p.salary ? 'border-black/25' : 'border-amber-500'}`}
      >
        <option value="">{p.salary ? 'Worked (salary)' : 'Why no hours?'}</option>
        {DAY_OFF.map((d) => (
          <option key={d.value} value={d.value}>
            {d.label}
          </option>
        ))}
      </select>
      {value && (
        <input
          type="text"
          value={text}
          maxLength={200}
          autoFocus={!p.off}
          disabled={p.disabled}
          onChange={(e) => setText(e.target.value)}
          placeholder="Comment - why?"
          aria-label={`${p.label} - comment`}
          className={`min-w-40 flex-1 rounded-md border bg-white px-2 py-1.5 text-sm text-black ${why ? 'border-black/25' : 'border-amber-500'}`}
        />
      )}
      {value && changed && (
        <button type="submit" disabled={p.disabled || !why} className="rounded-md bg-black px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
          Save
        </button>
      )}
      {value && changed && !why && <span className="text-xs text-amber-800">Add a comment to save it.</span>}
      {written && (
        <button type="button" disabled={p.disabled} onClick={() => p.onSave(written, 'From their timesheet')} className="text-xs underline">
          Use “{DAY_OFF.find((d) => d.value === written)!.label}” from the timesheet
        </button>
      )}
    </form>
  )
}
