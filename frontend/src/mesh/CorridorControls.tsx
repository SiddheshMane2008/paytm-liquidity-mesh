import { ChevronDown, Check, RotateCcw, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { flagClassForCorridor, toFriendlyError, type CorridorDTO } from './api'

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
  corridors: CorridorDTO[]
  reset: () => Promise<void>
}) {
  const [cursor, focus] = useState(-1)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  const count = corridors.length
  const safeIndex = Math.max(0, Math.min(count - 1, index))
  const c = corridors[safeIndex]
  const open = cursor >= 0

  useEffect(() => {
    if (!open) return
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) focus(-1)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  if (!c) return null

  function select(i: number) {
    if (i !== safeIndex && i >= 0 && i < count) choose(i)
    focus(-1)
    trigger.current?.focus()
  }

  function openResetModal() {
    setError('')
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal()
    }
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
          type="button"
          className="routePicker"
          ref={trigger}
          role="combobox"
          aria-label={`Payment corridor: India to ${c.name}`}
          aria-expanded={open}
          aria-controls="markets"
          aria-activedescendant={open ? `market-${cursor}` : undefined}
          onClick={() => focus(open ? -1 : safeIndex)}
          onKeyDown={(e) => {
            if (count === 0) return
            if (e.key === 'ArrowDown') {
              focus(open ? (cursor + 1) % count : safeIndex)
            } else if (e.key === 'ArrowUp') {
              focus(open ? (cursor - 1 + count) % count : safeIndex)
            } else if (e.key === 'Escape') {
              focus(-1)
            } else if (e.key === 'Home') {
              focus(0)
            } else if (e.key === 'End') {
              focus(count - 1)
            } else if (e.key === 'Enter' || e.key === ' ') {
              if (open) select(cursor)
              else focus(safeIndex)
            } else {
              return
            }
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          <span className={'flag ' + flagClassForCorridor(c.currency)} aria-hidden="true" />
          India ↔ {c.name} · {c.currency}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        {open && (
          <div
            id="markets"
            role="listbox"
            aria-label="Corridors"
            className="pickerMenu"
          >
            {corridors.map((r, i) => (
              <button
                type="button"
                key={r.currency}
                id={'market-' + i}
                role="option"
                aria-selected={safeIndex === i}
                className={cursor === i ? 'highlight' : ''}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => select(i)}
              >
                <span className={'flag ' + flagClassForCorridor(r.currency)} aria-hidden="true" />
                <span className="grow text-left">
                  <span>
                    {r.name} · {r.currency}
                  </span>
                  <span className="pickerMeta">
                    <span>
                      {r.rail} + UPI · {r.phase}
                    </span>
                    <span className={`pickerPeg ${r.peg.type === 'fixed' ? 'isFixed' : ''}`}>
                      {r.peg.type === 'fixed' ? `Peg ${r.peg.usdRate}` : 'Floating'}
                    </span>
                    <span>₹{r.indicativeInrRate}</span>
                  </span>
                </span>
                {i === safeIndex && <Check size={16} aria-hidden="true" />}
              </button>
            ))}
          </div>
        )}
      </div>

      <label className="motionControl">
        <input type="checkbox" role="switch" checked={reduced} onChange={toggle} />
        Reduce motion
      </label>

      <button type="button" className="clearDemo" onClick={openResetModal}>
        <RotateCcw size={14} aria-hidden="true" />
        Reset demo data
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onCancel={(e) => {
          if (saving) e.preventDefault()
        }}
        onClick={(e) => {
          if (e.target === dialog.current && !saving) dialog.current.close()
        }}
      >
        <div className="whitespace-normal">
          <div className="flex items-center justify-between gap-4">
            <h2 id={titleId}>Reset demo data?</h2>
            <button
              type="button"
              aria-label="Close"
              disabled={saving}
              onClick={() => dialog.current?.close()}
            >
              <X size={18} />
            </button>
          </div>
          <p>
            Restores the signed-in demo account’s baseline balances and sample orders via immutable
            compensating ledger journals. Audit history remains preserved.
          </p>
          {error && (
            <p role="alert" className="mt-3 text-sm font-medium text-[#9e1f33]">
              {error}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-3">
            <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button
              type="button"
              className="outlineBtn"
              disabled={saving}
              onClick={async () => {
                setSaving(true)
                setError('')
                try {
                  await reset()
                  dialog.current?.close()
                } catch (err) {
                  setError(
                    toFriendlyError(
                      err,
                      'Couldn’t reset demo data right now. Please try again.',
                    ),
                  )
                } finally {
                  setSaving(false)
                }
              }}
            >
              {saving ? 'Resetting…' : error ? 'Retry' : 'Start fresh'}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  )
}
