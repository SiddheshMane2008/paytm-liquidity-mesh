import { ChevronDown, Check, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Corridor } from './corridors'
export default function CorridorControls({
  index,
  choose,
  reduced,
  toggle,
  corridors,
  reset,
}: {
  index: number
  choose: (n: number) => void
  reduced: boolean
  toggle: () => void
  corridors: Corridor[]
  reset: () => Promise<void>
}) {
  const [cursor, focus] = useState(-1),
    [saving, setSaving] = useState(false),
    [failed, setFailed] = useState(false)
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDialogElement>(null)
  const c = corridors[index],
    open = cursor >= 0
  useEffect(() => {
    if (!open) return
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) focus(-1)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  function select(i: number) {
    if (i !== index) choose(i)
    focus(-1)
    trigger.current?.focus()
  }
  return (
    <div className="corridorControls">
      <div
        ref={root}
        className="picker"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) focus(-1)
        }}
      >
        <button
          className="routePicker"
          ref={trigger}
          role="combobox"
          aria-label={`Payment corridor: India to ${c.name}`}
          aria-expanded={open}
          aria-controls="markets"
          aria-activedescendant={open ? `market-${cursor}` : undefined}
          onClick={() => focus(open ? -1 : index)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              focus(open ? (cursor + (e.key === 'ArrowDown' ? 1 : 3)) % 4 : index)
            } else if (e.key === 'Escape') focus(-1)
            else if (e.key === 'Home') focus(0)
            else if (e.key === 'End') focus(3)
            else if (e.key === 'Enter' || e.key === ' ') {
              if (open) select(cursor)
              else focus(index)
            } else return
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          <span className={'flag ' + c.flag} /> India ↔ {c.name} · {c.currency}
          <ChevronDown size={16} />
        </button>
        {open && (
          <div
            id="markets"
            role="listbox"
            aria-label="Corridors"
            className="absolute top-full mt-2 w-80 rounded-2xl border border-sky-100 bg-white p-2 shadow-xl"
          >
            {corridors.map((r, i) => (
              <button
                key={r.currency}
                id={'market-' + i}
                role="option"
                aria-selected={index === i}
                className={cursor === i ? 'highlight' : ''}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => select(i)}
              >
                <span className={'flag ' + r.flag} />
                <span className="grow text-left">
                  {r.name} · {r.currency}
                  <span className="block text-xs font-normal text-slate-600">
                    {r.rail} + UPI {r.phase && `· ${r.phase}`}
                  </span>
                </span>
                {i === index && <Check size={16} />}
              </button>
            ))}
          </div>
        )}
      </div>
      <label className="motionControl">
        <input type="checkbox" role="switch" checked={reduced} onChange={toggle} /> Reduce motion
      </label>
      <button className="clearDemo" onClick={() => dialog.current?.showModal()}>
        <RotateCcw size={14} />
        Reset demo data
      </button>
      <dialog
        ref={dialog}
        onCancel={(e) => {
          if (saving) e.preventDefault()
        }}
      >
        <div className="whitespace-normal">
          <h2>Reset demo data?</h2>
          <p>
            Start fresh in this browser across all four corridors. Your previous simulated activity
            will be archived.
          </p>
          {failed && <p role="alert">Couldn’t reset the demo. Please try again.</p>}
          <div className="mt-5 flex justify-end gap-5">
            <button disabled={saving} onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button
              className="outlineBtn"
              disabled={saving}
              onClick={async () => {
                setSaving(true)
                try {
                  await reset()
                  dialog.current?.close()
                  setFailed(false)
                } catch {
                  setFailed(true)
                } finally {
                  setSaving(false)
                }
              }}
            >
              {saving ? 'Resetting…' : failed ? 'Retry' : 'Start fresh'}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  )
}
