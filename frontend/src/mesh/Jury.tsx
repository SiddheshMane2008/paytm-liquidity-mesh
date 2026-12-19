import { useEffect, useState } from 'react'
import City from './City'
import { calculate, type Corridor } from './corridors'
import { parse, rupees } from './amounts'
import { cash, demoUser } from './demo'
import { operations, resetDemoData } from './ledger'
export default function Jury({ market: c }: { market: Corridor }) {
  const [seconds, set] = useState(0),
    [playing, play] = useState(true)
  const [story] = useState(() => {
    const profile = demoUser('NRI', 0),
      amount = parse(c.amounts[0]),
      q = calculate(amount, 0, c),
      ops = operations(resetDemoData([c]), c)
    ops.createOrder(c.currency, amount)
    ops.createOrder('INR', q.transfer)
    const match = ops.runFifoMatch()[0],
      invoice = ops.createInvoice(q.transfer)
    ops.generateEFIRA(invoice.id)
    return [
      [
        'Demo wallet',
        cash(c.currency, amount * 2),
        `${profile.name} starts with two transfers’ worth of funds in a separate practice wallet.`,
      ],
      [
        'Send money home',
        rupees(q.transfer),
        `Send ${cash(c.currency, amount)} to family@demo. The wallet pays an extra ${cash(c.currency, Math.round((amount * c.feeBps) / 10000))} in fees.`,
      ],
      [
        'Match locally',
        rupees(match.amount),
        `The oldest compatible orders pair first. ${c.rail} and UPI handle the two local payouts.`,
      ],
      [
        'Fund an invoice',
        rupees(invoice.net),
        `An exporter receives funds after a ${rupees(invoice.fee)} fee. A simulated e-FIRA records the payment.`,
      ],
      [
        'Protect the pools',
        rupees(ops.getBuffer()),
        'The treasury buffer covers gaps when one side has more waiting payments. Partial orders keep their place.',
      ],
      [
        'Annual savings',
        rupees(q.swift * 12),
        'Compared with SWIFT at 4.20%, assuming one equal transfer each month and unchanged rates.',
      ],
    ]
  })
  useEffect(() => {
    if (!playing) return
    const start = performance.now() - seconds * 1000
    const timer = setInterval(() => {
      const n = Math.min(60, Math.floor((performance.now() - start) / 1000))
      set(n)
      if (n === 60) play(false)
    }, 100)
    return () => clearInterval(timer)
  }, [playing])
  const i = Math.min(5, Math.floor(seconds / 10)),
    [title, value, detail] = story[i]
  return (
    <main className="desk">
      <div className="titleRow">
        <h1>Jury demo</h1>
        <span>Simulated · {seconds} / 60 seconds</span>
      </div>
      <section className="card midnight text-center receipt">
        <span className="eyebrow">
          {i + 1} / 6 · {title}
        </span>
        <h1>{value}</h1>
        <p className="min-h-14 max-w-xl mx-auto">{detail}</p>
        <div className="relative h-40">
          <City />
        </div>
        <progress
          className="w-full accent-cyan-400"
          value={seconds}
          max={60}
          aria-label="Playback"
        />
      </section>
      <div className="flex justify-center gap-4 mt-5">
        <button
          className="cta"
          onClick={() => {
            if (seconds === 60) set(0)
            play(!playing)
          }}
        >
          {seconds === 60 ? 'Replay' : playing ? 'Pause' : 'Resume'}
        </button>
        <a className="outlineBtn" href="#home">
          Stop & return home
        </a>
      </div>
    </main>
  )
}
