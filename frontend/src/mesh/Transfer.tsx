import { useRef, useState } from 'react'
import { ArrowRight, Check, CircleCheck } from 'lucide-react'
import type { Funds } from './Wallet'
import { parse, rupees } from './amounts'
import { convert, quote } from './corridors'
import { cash, draftKey, readDraft, saveDraft, record, send, download } from './demo'
export function Steps({ labels, step }: { labels: string[]; step: number }) {
  return (
    <ol className="steps">
      {labels.map((label, i) => (
        <li
          key={i}
          aria-current={i === step ? 'step' : undefined}
          className={step >= i ? 'passed' : ''}
        >
          <span>{i < step ? <Check size={16} /> : i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  )
}
export function Line({ name, value }: { name: string; value: string }) {
  return (
    <div className="line">
      <span>{name}</span>
      <b>{value}</b>
    </div>
  )
}
export function useDraft<T extends object>(id: string, initial: T) {
  const [data, set] = useState(() => readDraft(id, initial))
  function patch(values: Partial<T>) {
    const v = { ...data, ...values }
    saveDraft(id, v)
    set(v)
  }
  return [data, patch] as const
}
export default function Transfer({ market: c, markets, user, wallet, refresh }: Funds) {
  const code = c.currency,
    key = draftKey(user, c, 'send'),
    initial = { step: 0, amount: c.amounts[0], upi: 'family@demo', id: '', useYield: false },
    [d, patch] = useDraft(key, initial),
    [busy, wait] = useState(false),
    [error, warn] = useState(''),
    lock = useRef(false)
  const [investment, invest] = useState('1,00,000'),
    [yieldRate, rate] = useState(10)
  const amount = parse(d.amount),
    fee = Math.round((amount * c.feeBps) / 10000),
    total = amount + fee,
    inr = convert(amount, c),
    balance = wallet.balance[code],
    short = total > balance,
    ok = /^[a-zA-Z0-9][\w.-]{1,40}@[a-zA-Z][a-zA-Z0-9]{1,30}$/.test(d.upi),
    step = d.step
  async function next() {
    if (lock.current) return
    warn('')
    if (step < 2) {
      patch({ step: step + 1 })
      return
    }
    if (short || !inr || !ok) return
    lock.current = true
    wait(true)
    try {
      const order = await send('createOrder', code, { side: code, amount })
      record(user, markets, 'Family transfer', { [code]: -total }, order.id, cash(code, fee))
      refresh()
      patch({ step: 3, id: order.id })
    } catch {
      warn('We couldn’t confirm the order. Check your activity before retrying.')
    } finally {
      wait(false)
      lock.current = false
    }
  }
  return (
    <main className="desk">
      <div className="titleRow">
        <h1>Send money home</h1>
        <Steps labels={['Amount', 'Family', 'Review', 'Receipt']} step={step} />
      </div>
      <div className="columns">
        <section className="card formBox">
          <span className="eyebrow">{c.rail} → UPI · SIMULATED</span>
          <h2>
            {
              [
                'How much are you sending?',
                'Who gets the money?',
                'Check your payment',
                'Payment recorded',
              ][step]
            }
          </h2>
          {step === 0 ? (
            <>
              <label>
                You send · {code}
                <input
                  inputMode="decimal"
                  value={d.amount}
                  onChange={(e) => patch({ amount: e.target.value })}
                />
              </label>
              <Line name="Available in wallet" value={cash(code, balance)} />
              {!inr && (
                <p role="alert">Enter a positive amount below one billion, up to two decimals.</p>
              )}
              <a className="text-sky-700 inline-block mt-3 font-semibold" href="#wallet">
                Add money first →
              </a>
            </>
          ) : step === 1 ? (
            <>
              <p className="muted">Use a made-up UPI ID only. No real payment will be sent.</p>
              <label>
                Family UPI ID
                <input
                  value={d.upi}
                  maxLength={72}
                  onChange={(e) => patch({ upi: e.target.value.trim() })}
                />
              </label>
              {!ok && (
                <p role="alert">Try a name followed by @ and a provider, like family@demo.</p>
              )}
            </>
          ) : (
            <>
              <Line name="Family UPI ID" value={d.upi} />
              <Line name="Wallet debit" value={cash(code, total)} />
              {step === 3 ? (
                <>
                  <p className="summary">
                    <CircleCheck /> Wallet debited · Order submitted for local matching. No real
                    money moved.
                  </p>
                  <small>Reference · {d.id}</small>
                  <button
                    className="outlineBtn mt-4"
                    onClick={() =>
                      download(
                        'transfer.txt',
                        `Simulated Paytm transfer\n${d.id}\n${d.upi}\n${cash(code, amount)} + ${cash(code, fee)} fee\n${quote(c)}\nFamily: ${rupees(inr)}`,
                      )
                    }
                  >
                    Download receipt
                  </button>
                  <a href="#dashboard" className="guestRoute">
                    Track local matching →
                  </a>
                </>
              ) : (
                <p className="summary">
                  The fee is charged separately, so your family gets the full converted amount.
                </p>
              )}
            </>
          )}
          {short && step < 3 && (
            <div role="alert">
              You need {cash(code, total - balance)} more.{' '}
              <a className="underline" href="#wallet">
                Add money
              </a>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {step === 3 ? (
            <button className="run" onClick={() => patch(initial)}>
              New transfer
            </button>
          ) : (
            <button
              className="run"
              disabled={busy || !inr || short || (step > 0 && !ok)}
              onClick={next}
            >
              {busy ? 'Saving…' : ['Continue', 'Review transfer', 'Confirm transfer'][step]}
              <ArrowRight />
            </button>
          )}
          {step > 0 && step < 3 && (
            <button
              className="mx-auto mt-3"
              disabled={busy}
              onClick={() => {
                warn('')
                patch({ step: step - 1 })
              }}
            >
              Back
            </button>
          )}
        </section>
        <div>
          <section className="card midnight receipt">
            <span className="eyebrow">FAMILY RECEIVES · INDIA</span>
            <h1>{inr ? rupees(inr) : '—'}</h1>
            <Line name="You send" value={cash(code, amount)} />
            <Line name="Simulated rate" value={quote(c)} />
            <Line name={`Fee · ${(c.feeBps / 100).toFixed(2)}%`} value={cash(code, fee)} />
            <Line name="Simulated delivery" value="1.4 seconds" />
          </section>
          <section className="card mt-4">
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={d.useYield}
                onChange={(e) => patch({ useYield: e.target.checked })}
              />
              Put my idle NRE deposit to work
            </label>
            <p className="muted">
              Explore funding 30-day export invoices · 9–11% simulated annual yield
            </p>
            {d.useYield && (
              <>
                <label className="control">
                  Deposit in INR
                  <input value={investment} onChange={(e) => invest(e.target.value)} />
                </label>
                <label className="control">
                  Annual yield · {yieldRate}%
                  <input
                    type="range"
                    min="9"
                    max="11"
                    step="0.5"
                    value={yieldRate}
                    className="w-full"
                    onChange={(e) => rate(+e.target.value)}
                  />
                </label>
                <Line
                  name="30-day earnings"
                  value={
                    parse(investment)
                      ? rupees(Math.round((((parse(investment) * yieldRate) / 100) * 30) / 365))
                      : 'Enter an amount'
                  }
                />
                <small>
                  Simple interest for 30/365 days. Not guaranteed: a late or missed buyer payment
                  can reduce your return.
                </small>
              </>
            )}
          </section>
        </div>
      </div>
    </main>
  )
}
