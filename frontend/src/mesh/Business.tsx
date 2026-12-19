import { useEffect, useRef, useState } from 'react'
import { ArrowRight, FileCheck2, ShieldCheck } from 'lucide-react'
import { Steps, Line, useDraft } from './Transfer'
import { cash, download, draftKey, record, send } from './demo'
import { parse, rupees } from './amounts'
import type { Funds } from './Wallet'
import { quote } from './corridors'
export default function Business({ market: c, markets, user, wallet, refresh }: Funds) {
  const initial = { amount: c.amounts[1], step: 0, id: '', receipt: '', expires: 0 },
    [d, patch] = useDraft(draftKey(user, c, 'invoice'), initial)
  const [now, tick] = useState(Date.now),
    [busy, set] = useState(false),
    [error, warn] = useState(''),
    lock = useRef(false)
  const seconds = Math.max(0, Math.ceil((d.expires - now) / 1000)),
    amount = parse(d.amount),
    fee = Math.round((amount * 150) / 10000),
    net = amount - fee
  useEffect(() => {
    if (!d.expires || Date.now() > d.expires) return
    const timer = setInterval(() => {
      tick(Date.now())
      if (Date.now() >= d.expires) clearInterval(timer)
    }, 250)
    return () => clearInterval(timer)
  }, [d.expires])
  async function next() {
    if (lock.current || !amount) return
    warn('')
    if (!d.step) {
      patch({ step: 1 })
      return
    }
    lock.current = true
    set(true)
    try {
      if (d.step === 1) {
        const invoice = await send('createInvoice', c.currency, { amount })
        record(
          user,
          markets,
          'Invoice funding',
          { INR: invoice.net },
          invoice.id,
          cash('INR', invoice.fee),
        )
        refresh()
        patch({ step: 2, id: invoice.id })
      } else if (d.step === 2) {
        const receipt = await send('generateEFIRA', c.currency, { id: d.id })
        const shield = await send('startFxShield', c.currency)
        tick(Date.now())
        patch({ step: 3, receipt: receipt.id, expires: shield.expires })
      }
    } catch {
      warn('Couldn’t confirm this step. Check activity before retrying.')
    } finally {
      set(false)
      lock.current = false
    }
  }
  const status = ['Invoice added', 'Wallet funded', 'e-FIRA generated', 'FX shield']
  return (
    <main className="desk">
      <div className="titleRow">
        <h1>Get business funding</h1>
        <Steps step={d.step} labels={['Invoice', 'Review', 'Funding', 'Records']} />
      </div>
      <div className="columns">
        <section className="card formBox">
          <span className="eyebrow">{c.name} → INDIA · SIMULATED</span>
          <h2>
            {
              [
                'Add your export invoice',
                'Review your funding',
                'Funds added to wallet',
                'Your records are ready',
              ][d.step]
            }
          </h2>
          {!d.step ? (
            <>
              <p>Estimate funds for a 30-day invoice. Use a sample amount only.</p>
              <label>
                Invoice amount · INR
                <input
                  inputMode="decimal"
                  value={d.amount}
                  onChange={(e) => patch({ amount: e.target.value })}
                />
              </label>
              {!amount && (
                <p role="alert">Use a positive amount under one billion with up to two decimals.</p>
              )}
              <p className="summary">
                {c.credit || 'NRI-backed credit'} · {c.rail} + UPI
              </p>
            </>
          ) : d.step === 1 ? (
            <>
              <Line name="Invoice term" value="30 days" />
              <Line name="Wallet after funding" value={rupees(wallet.balance.INR + net)} />
              <p className="summary">
                We’ll deduct the 1.5% fee once. Only the net amount goes to your INR wallet.
              </p>
            </>
          ) : (
            <>
              <Line name="Wallet credit" value={rupees(net)} />
              <small>Invoice · {d.id}</small>
              {d.step === 2 ? (
                <p className="summary">
                  Get a simulated record of your incoming payment (e-FIRA) and hold the exchange
                  rate for 60 seconds.
                </p>
              ) : (
                <>
                  <div className="summary">
                    <ShieldCheck />{' '}
                    <b>FX shield · {seconds ? `${seconds}s remaining` : 'Expired'}</b>
                    <p>{quote(c)} · Simulated. You can finish now.</p>
                  </div>
                  <button
                    className="outlineBtn"
                    onClick={() =>
                      download(
                        'simulated-e-FIRA.txt',
                        `Simulated e-FIRA · not a legal document\nRecord: ${d.receipt}\nInvoice: ${d.id}\nCorridor: ${c.name} to India\nGross: ${rupees(amount)}\nFee: ${rupees(fee)}\nNet: ${rupees(net)}`,
                      )
                    }
                  >
                    <FileCheck2 />
                    Download e-FIRA
                  </button>
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          {d.step < 3 ? (
            <button className="run" disabled={!amount || busy} onClick={next}>
              {busy ? 'Saving…' : ['Review funding', 'Confirm funding', 'Generate e-FIRA'][d.step]}
              <ArrowRight />
            </button>
          ) : (
            <a className="primaryLink mt-4" href="#wallet">
              Finish & view wallet <ArrowRight />
            </a>
          )}
          {d.step === 1 && (
            <button disabled={busy} className="mx-auto mt-3" onClick={() => patch({ step: 0 })}>
              Edit invoice
            </button>
          )}
          {d.step === 3 && (
            <button className="mx-auto mt-4" onClick={() => patch(initial)}>
              Add another invoice
            </button>
          )}
        </section>
        <div>
          <section className="card midnight receipt">
            <span className="eyebrow">NET WALLET CREDIT</span>
            <h1>{amount ? rupees(net) : '—'}</h1>
            <Line name="Invoice amount" value={rupees(amount)} />
            <Line name="Origination fee · 1.5%" value={rupees(fee)} />
          </section>
          <section className="card mt-4">
            <h2>Funding status</h2>
            {status.map((name, i) => (
              <Line
                key={name}
                name={name}
                value={
                  i === 3 && d.expires
                    ? seconds
                      ? 'Active'
                      : 'Expired'
                    : i < d.step
                      ? 'Complete'
                      : 'Pending'
                }
              />
            ))}
          </section>
        </div>
      </div>
    </main>
  )
}
