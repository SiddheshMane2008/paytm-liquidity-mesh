import { useRef, useState } from 'react'
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  Download,
  WalletCards,
  Plus,
} from 'lucide-react'
import {
  cash,
  download,
  rateOf,
  record,
  totalINR,
  type Wallet,
  type Persona,
  type Entry,
} from './demo'
import { format, parse, rupees } from './amounts'
import type { Corridor } from './corridors'
export type Funds = {
  markets: Corridor[]
  market: Corridor
  user: Persona
  wallet: Wallet
  refresh: () => void
}
const day = (date: string) => new Date(date).toLocaleDateString('sv-SE')
const movement = (e: Entry, code: string) =>
  Object.entries(e.delta)
    .filter(([c]) => !code || code === c)
    .map(([c, n]) => (n > 0 ? '+' : '−') + cash(c, Math.abs(n)))
    .join('  /  ')
export function Activity({ entries, code = '' }: { entries: Entry[]; code?: string }) {
  return (
    <div>
      {entries.length === 0 && (
        <p className="summary">No matching activity. Try a different filter.</p>
      )}
      {entries.map((e) => (
        <div className="activity" key={e.ref}>
          <span className="roundIcon">
            {Object.values(e.delta)[0] < 0 ? <ArrowUpRight /> : <ArrowDownLeft />}
          </span>
          <div className="grow">
            <b>{e.type}</b>
            <small>
              {day(e.at)} · {e.ref}
            </small>
          </div>
          <div className="text-right max-w-[50%]">
            <b>{movement(e, code)}</b>
            {e.fee && <small>Fee: {e.fee}</small>}
          </div>
        </div>
      ))}
    </div>
  )
}
export default function WalletView({
  markets,
  market,
  user,
  wallet,
  refresh,
  page,
}: { page: string } & Funds) {
  const [code, pick] = useState(market.currency),
    [to, target] = useState('INR'),
    [value, edit] = useState(''),
    [kind, action] = useState(''),
    [type, filter] = useState(''),
    [date, when] = useState(''),
    [currency, limit] = useState(''),
    [notice, say] = useState('')
  const modal = useRef<HTMLDialogElement>(null),
    lock = useRef(false)
  const codes = Object.keys(wallet.balance),
    statement = page === '#statement',
    add = kind === 'Add money',
    swap = kind === 'Convert',
    amount = parse(value),
    balance = wallet.balance[code],
    fee = swap ? Math.round(amount * 0.004) : 0,
    rate = rateOf(markets, code) / rateOf(markets, to),
    received = Math.round((amount - fee) * rate),
    short = !add && amount > balance
  const options = codes.map((c) => <option key={c}>{c}</option>)
  const entries = wallet.entries.filter(
    (e) =>
      (!type || e.type === type) &&
      (!date || day(e.at) === date) &&
      (!currency || currency in e.delta),
  )
  const quick =
    code === 'INR' ? 10000 : parse(markets.find((c) => c.currency === code)!.amounts[0]) / 1000
  function open(name: string) {
    action(name)
    edit(format(quick))
    say('')
    lock.current = false
    modal.current?.showModal()
  }
  function change(c: string) {
    pick(c)
    if (c === to) target(code)
  }
  function save() {
    if (lock.current || short || !amount || (swap && !received)) return
    lock.current = true
    try {
      record(
        user,
        markets,
        kind,
        { [code]: add ? amount : -amount, ...(swap ? { [to]: received } : {}) },
        undefined,
        swap ? cash(code, fee) : undefined,
      )
      refresh()
      modal.current?.close()
      say(kind + ' complete · ' + cash(code, amount))
    } catch {
      lock.current = false
      say('Couldn’t update this wallet. Please retry.')
    }
  }
  return (
    <main className="desk">
      <div className="titleRow">
        <h1>{statement ? 'Wallet statement' : 'My wallet'}</h1>
        <a className="outlineBtn" href={statement ? '#wallet' : '#statement'}>
          {statement ? 'Back to wallet' : 'View statement →'}
        </a>
      </div>
      {statement ? (
        <section className="card">
          <div className="filters">
            <select aria-label="Type" value={type} onChange={(e) => filter(e.target.value)}>
              <option value="">All types</option>
              {[...new Set(wallet.entries.map((e) => e.type))].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
            <input
              aria-label="Date"
              type="date"
              value={date}
              onChange={(e) => when(e.target.value)}
            />
            <select aria-label="Currency" value={currency} onChange={(e) => limit(e.target.value)}>
              <option value="">All currencies</option>
              {options}
            </select>
            <button
              onClick={() => {
                limit('')
                when('')
                filter('')
              }}
            >
              Clear
            </button>
            <button
              className="cta"
              onClick={() =>
                download(
                  'mesh-statement.txt',
                  [
                    'Paytm Liquidity Mesh · Simulated wallet',
                    ...entries.map((e) =>
                      [e.at, e.ref, e.type, movement(e, currency), e.fee || ''].join(' | '),
                    ),
                  ].join('\n'),
                )
              }
            >
              <Download size={17} />
              Download
            </button>
          </div>
          <Activity entries={entries} code={currency} />
        </section>
      ) : (
        <>
          <div className="columns">
            <section className="card midnight moneyHero">
              <span className="eyebrow">
                <WalletCards size={18} />
                TOTAL BALANCE · SIMULATED RATES
              </span>
              <h1>{rupees(totalINR(wallet, markets))}</h1>
              <p>{cash(code, balance)} available</p>
              <div className="flex gap-2 mt-6 flex-wrap">
                {['Add money', 'Withdraw', 'Convert'].map((n, i) => (
                  <button key={n} className="outlineBtn" onClick={() => open(n)}>
                    {i === 0 ? (
                      <Plus size={16} />
                    ) : i === 1 ? (
                      <ArrowUpRight size={16} />
                    ) : (
                      <ArrowLeftRight size={16} />
                    )}
                    {n}
                  </button>
                ))}
              </div>
              <p className="mt-4" role="status">
                {notice ||
                  (balance < quick * 100
                    ? 'Low balance · Add money to continue.'
                    : 'Choose a currency to manage its balance.')}
              </p>
            </section>
            <section className="card">
              <h2>Your balances</h2>
              {codes.map((c) => (
                <button
                  className="currencyRow"
                  key={c}
                  aria-pressed={code === c}
                  onClick={() => {
                    change(c)
                    say('')
                  }}
                >
                  <span
                    className={'flag ' + (markets.find((m) => m.currency === c)?.flag || 'india')}
                  />
                  {c}
                  <span className="grow text-left text-xs text-slate-500">
                    {c === 'INR' ? 'India' : `1 ${c} = ₹${rateOf(markets, c)}`}
                  </span>
                  <b>{format(wallet.balance[c] / 100)}</b>
                </button>
              ))}
            </section>
          </div>
          <section className="card mt-5">
            <div className="flex justify-between">
              <h2>Recent activity</h2>
              <a href="#statement">View all →</a>
            </div>
            <Activity entries={wallet.entries.slice(0, 4)} />
          </section>
        </>
      )}
      <dialog ref={modal}>
        <div className="formBox">
          <h2>{kind}</h2>
          <p>Simulated only · No bank details needed</p>
          <label>
            Currency
            <select value={code} onChange={(e) => change(e.target.value)}>
              {options}
            </select>
          </label>
          <label>
            Amount · {cash(code, balance)} available
            <input inputMode="decimal" value={value} onChange={(e) => edit(e.target.value)} />
          </label>
          <div className="flex gap-2 mt-3">
            {[1, 2, 5].map((n) => (
              <button key={n} className="outlineBtn" onClick={() => edit(format(quick * n))}>
                {format(quick * n)}
              </button>
            ))}
          </div>
          {swap && (
            <>
              <label>
                Convert to
                <select value={to} onChange={(e) => target(e.target.value)}>
                  {codes
                    .filter((c) => c !== code)
                    .map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                </select>
              </label>
              <div className="summary">
                Simulated · 1 {code} = {+rate.toPrecision(6)} {to}
                <br />
                Fee (0.40%): {cash(code, fee)}
                <br />
                <b>You get {cash(to, received)}</b>
              </div>
            </>
          )}
          {!amount || (swap && !received) ? (
            <p role="alert">
              Enter a positive amount with up to two decimals, below one billion and large enough to
              convert.
            </p>
          ) : short ? (
            <div role="alert">
              Not enough {code}.<button onClick={() => open('Add money')}>Add money</button>
            </div>
          ) : null}
          {notice && <p role="alert">{notice}</p>}
          <button className="run" disabled={short || !amount || (swap && !received)} onClick={save}>
            Confirm {kind.toLowerCase()}
          </button>
          <button className="mx-auto mt-4" onClick={() => modal.current?.close()}>
            Cancel
          </button>
        </div>
      </dialog>
    </main>
  )
}
