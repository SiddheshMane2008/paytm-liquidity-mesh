import { useState } from 'react'
import { ArrowRight, TrendingUp } from 'lucide-react'
import { calculate, quote, type Corridor } from './corridors'
import { parse, rupees } from './amounts'
import { Line } from './Transfer'

export default function Savings({ market: c }: { market: Corridor }) {
  const [value, edit] = useState(c.amounts[0])
  const [comparison, select] = useState(1)
  const { transfer, fees } = calculate(parse(value), 0, c)
  const saved = fees[comparison] - fees[0]
  const names = ['Liquidity Mesh', 'Traditional SWIFT', 'Legacy remit wallet']
  return (
    <main className="desk">
      <div className="titleRow">
        <h1>Annual savings estimator</h1>
        <span className="eyebrow">{c.name} → India · Simulated</span>
      </div>
      <div className="columns">
        <section className="card formBox">
          <h2>How much do you send each month?</h2>
          <label>
            Monthly transfer · {c.currency}
            <input inputMode="decimal" value={value} onChange={(e) => edit(e.target.value)} />
          </label>
          {!transfer && (
            <p role="alert">
              Enter a positive amount below one billion that converts to at least ₹0.01.
            </p>
          )}
          <label>
            Compare with
            <select value={comparison} onChange={(e) => select(+e.target.value)}>
              <option value="1">Traditional SWIFT · 4.20%</option>
              <option value="2">Legacy remit wallet · 6.36%</option>
            </select>
          </label>
          <Line name="Simulated rate" value={quote(c)} />
          <Line name="Monthly transfer" value={transfer ? rupees(transfer) : '—'} />
          <p className="summary">
            We compare fees for 12 equal transfers at today’s simulated rate. Actual fees and
            exchange rates can change.
          </p>
        </section>
        <div>
          <section className="card midnight receipt" aria-live="polite">
            <span className="eyebrow">
              <TrendingUp size={18} />
              Estimated yearly savings
            </span>
            <h1>{transfer ? rupees(12 * saved) : '—'}</h1>
            <Line name="Monthly savings" value={transfer ? rupees(saved) : '—'} />
          </section>
          <section className="card mt-4">
            <h2>Fees over 12 months</h2>
            {[comparison, 0].map((i) => (
              <div key={i}>
                <Line
                  name={names[i] + (i ? '' : ` · ${c.feeBps / 100}%`)}
                  value={transfer ? rupees(12 * fees[i]) : '—'}
                />
                <div className="rounded-full h-2 bg-sky-50">
                  <div
                    className={
                      i ? 'bg-slate-400 h-full rounded-full' : 'bg-sky-500 h-full rounded-full'
                    }
                    style={{
                      width: `${fees[comparison] ? (100 * fees[i]) / fees[comparison] : 0}%`,
                    }}
                  />
                </div>
              </div>
            ))}
            <a href="#send" className="guestRoute">
              Explore a transfer <ArrowRight size={16} />
            </a>
          </section>
        </div>
      </div>
    </main>
  )
}
