import { useState, useEffect, useRef } from 'react'
import { ArrowLeftRight, Layers, Plus, ShieldCheck, RefreshCw } from 'lucide-react'
import { convert, type Corridor } from './corridors'
import { parse, rupees } from './amounts'
import { cash, send } from './demo'
import type { Ledger } from './ledger'
import { Line } from './Transfer'
type Snapshot = {
  orders: Ledger['orders']
  history: Ledger['transactions']
  pools: { india: number; foreign: number }
  buffer: number
}
export default function Dashboard({ market: c, member }: { market: Corridor; member: boolean }) {
  const [data, set] = useState<Snapshot>(),
    [spike, stress] = useState(false),
    [busy, wait] = useState(false),
    [error, warn] = useState(''),
    [status, announce] = useState(''),
    [side, choose] = useState(1),
    [amount, edit] = useState(c.amounts[1]),
    [auto, match] = useState(true)
  const lock = useRef(false),
    code = c.currency,
    sides = [code, 'INR']
  async function load() {
    const [orders, history, pools, buffer] = await Promise.all(
      ['listOrders', 'getTransactions', 'getPools', 'getBuffer'].map((action) =>
        send(action, code),
      ),
    )
    set({ orders, history: history.reverse(), pools, buffer })
  }
  async function run(type: string) {
    if (lock.current) return
    lock.current = true
    wait(true)
    warn('')
    announce('')
    try {
      if (type === 'add') {
        await send('createOrder', code, { side: sides[side], amount: parse(amount) })
        await load()
        announce('Order queued')
        if (auto) await new Promise((r) => setTimeout(r, 650))
      }
      if (type === 'match' || (type === 'add' && auto)) {
        const matches = await send('runFifoMatch', code)
        announce(
          matches.length
            ? `Matched ${rupees(matches.reduce((n: number, m: { amount: number }) => n + m.amount, 0))} · oldest first`
            : 'Waiting for an order on the other side.',
        )
      }
      await load()
    } catch {
      warn('Couldn’t sync this queue. Refresh before adding another order.')
    } finally {
      wait(false)
      lock.current = false
    }
  }
  useEffect(() => {
    void run('refresh')
  }, [])
  const validAmount = side ? parse(amount) : convert(parse(amount), c)
  const pending = data?.orders.filter((o) => o.remaining > 0) || [],
    difference = pending.reduce((sum, o) => sum + (o.side === 'INR' ? -1 : 1) * o.remaining, 0),
    capacity = data?.buffer || 0,
    used = Math.abs(difference) + (spike ? capacity : 0),
    percent = capacity ? Math.min(100, Math.round((used * 100) / capacity)) : 0
  return (
    <main className="desk">
      <div className="titleRow">
        <div>
          <h1>Corridor dashboard</h1>
          <p className="muted">
            {c.name} ↔ India · {c.rail} + UPI · Simulated in this browser
          </p>
        </div>
        <button className="outlineBtn" disabled={busy} onClick={() => run('refresh')}>
          <RefreshCw size={16} />
          {busy ? 'Updating…' : 'Refresh'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data ? (
        <div className="card">
          {error ? 'Use Refresh to retry.' : 'Loading pools and waiting payments…'}
        </div>
      ) : (
        <>
          <section className="card midnight metrics">
            <div>
              <span className="eyebrow">
                <Layers size={16} />
                {c.name} pool
              </span>
              <h2>{cash(code, data.pools.foreign)}</h2>
            </div>
            <div>
              <span className="eyebrow">
                <Layers size={16} />
                India pool
              </span>
              <h2>{rupees(data.pools.india)}</h2>
            </div>
            <div>
              <span className="eyebrow">
                <ShieldCheck size={17} />
                Treasury buffer · {percent}%
              </span>
              <progress value={percent} max={100} aria-label="Reserve pressure" />
              <div>
                {percent >= 80 ? 'High demand · ' : ''}
                {rupees(used)} needed / {rupees(capacity)}
              </div>
            </div>
            <button className="outlineBtn" onClick={() => stress(!spike)}>
              {spike ? 'End payday spike' : 'Simulate payday spike'}
            </button>
          </section>
          <div className="columns mt-5">
            <section className="card">
              <div className="flex justify-between items-center">
                <h2>Waiting payments</h2>
                <span className="eyebrow">FIFO · oldest first</span>
              </div>
              <p className="muted">
                The first unpaid order stays first, even after a partial match.
              </p>
              <div className="grid grid-cols-2 gap-3 my-4">
                {sides.map((s) => {
                  const queue = pending.filter((o) => o.side === s)
                  return (
                    <div className="queueLane" key={s}>
                      <b>
                        {s} · {queue.length} waiting
                      </b>
                      {!queue.length && <p className="muted">Queue clear</p>}
                      {queue.map((o, i) => (
                        <div className="queueOrder" key={o.id}>
                          <strong>
                            {i + 1}. {cash(s, o.amount)}
                          </strong>
                          <small>
                            {o.id.slice(0, 8)} · {o.status}
                            <br />
                            {rupees(o.remaining)} left
                          </small>
                        </div>
                      ))}
                    </div>
                  )
                })}
              </div>
              {member ? (
                <>
                  <div className="flex items-end gap-3">
                    <label className="w-32">
                      Side
                      <select
                        value={side}
                        onChange={(e) => {
                          choose(+e.target.value)
                          edit(c.amounts[+e.target.value])
                        }}
                      >
                        {sides.map((s, i) => (
                          <option value={i} key={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grow">
                      Simulated order
                      <input
                        inputMode="decimal"
                        value={amount}
                        onChange={(e) => edit(e.target.value)}
                      />
                    </label>
                  </div>
                  {!validAmount && (
                    <p role="alert">
                      Enter a positive amount with up to two decimals worth at least ₹0.01.
                    </p>
                  )}
                  <label className="flex gap-2 items-center mt-3">
                    <input type="checkbox" checked={auto} onChange={() => match(!auto)} />
                    Match automatically after adding
                  </label>
                  <div className="flex gap-3 mt-4">
                    <button
                      className="cta"
                      disabled={busy || !validAmount}
                      onClick={() => run('add')}
                    >
                      <Plus size={17} />
                      Add order
                    </button>
                    <button className="outlineBtn" disabled={busy} onClick={() => run('match')}>
                      <ArrowLeftRight size={17} />
                      Match oldest
                    </button>
                  </div>
                  <p className="muted" role="status">
                    {status || 'Queue examples don’t use your wallet.'}
                  </p>
                </>
              ) : (
                <a className="cta" href="#login">
                  Log in to add orders
                </a>
              )}
            </section>
            <section className="card">
              <h2>Transaction history</h2>
              <p className="muted">Orders, funding and matches · {code} / INR</p>
              <div className="history">
                {!data.history.length && (
                  <p className="summary">
                    No payments yet. Add an example order or try a transfer.
                  </p>
                )}
                {data.history.map((t) => (
                  <div className="activity" key={t.id}>
                    <span className="roundIcon">
                      <ArrowLeftRight size={18} />
                    </span>
                    <div className="grow">
                      <b>
                        {t.type === 'invoice'
                          ? 'Invoice funded'
                          : t.type === 'match'
                            ? 'Local match'
                            : 'Order received'}
                      </b>
                      <small>
                        {new Date(t.created_at).toLocaleString()} ·{' '}
                        {String(t.order ?? t.id).slice(0, 8)}
                      </small>
                    </div>
                    <strong>{cash(String(t.side || 'INR'), Number(t.net ?? t.amount))}</strong>
                  </div>
                ))}
              </div>
            </section>
          </div>
          <div className="columns mt-5">
            <section className="card">
              <h2>Why Paytm</h2>
              <Line name="MSME merchants" value="4.5 Cr+" />
              <Line name="Soundbox devices" value="1.64 Cr" />
              <Line name="FY26 revenue" value="₹8,437 Cr" />
            </section>
            <section className="card">
              <h2>Risks we manage</h2>
              <p className="mt-4">
                Payday spikes can leave a local pool short. A treasury buffer helps cover the gap.
              </p>
              <p className="my-3">India–UAE payments require RBI PA-CB and UAE licences.</p>
              <p>Late or missed export payments put NRI returns at risk.</p>
            </section>
          </div>
        </>
      )}
    </main>
  )
}
