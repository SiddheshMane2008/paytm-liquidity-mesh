import { useRef, useState, useEffect } from 'react'
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowDownUp,
  CircleHelp,
  RotateCcw,
  Shuffle,
  Info,
  Check,
  Clock3,
  Layers,
  ShieldCheck,
  X,
  TrendingDown,
  Zap,
} from 'lucide-react'
import City from './City'
import './mesh.css'

import { format, rupees, parse } from './amounts'
import { type Corridor, calculate, quote, sample } from './corridors'
import CorridorControls from './CorridorControls'
import './corridors.css'
import Home from './Home'
import WalletView from './Wallet'
import { WalletCards } from 'lucide-react'
import Dashboard from './Dashboard'
import Business from './Business'
import Transfer from './Transfer'
import { send, cash, readWallet, record, clearDemo } from './demo'
import Login from './Login'
import { currentPersona, choosePersona, type Persona } from './demo'
import './product.css'
import Jury from './Jury'
import Savings from './Savings'
import Nav from './Nav'
const notes = {
  'Jury walkthrough':
    'Six ten-second scenes show a separate sample wallet. Pause or replay without changing your own balance. Switching corridors starts a new walkthrough.',
  'Annual savings':
    'Enter a monthly amount and choose an alternative. The fee difference for one transfer is multiplied by twelve.',
  'Demo profiles':
    'Pick a demo profile for instant access. Use only made-up details. This interface does not authenticate real accounts.',
  'Using the wallet':
    'Choose a currency to add or withdraw simulated funds. Convert moves money between balances after a fee. Open the statement to filter or download your activity.',
  'Reading the dashboard':
    'The oldest order on each side is matched first. Add an opposite order to clear waiting payments. A partial order keeps its place. The two pools show local funds in this browser demo.',
  'Choose a starting point':
    'Sending money to India? Choose Send money home. Waiting for an export invoice to be paid? Choose Get business funding. To see how payments are matched and compare fees, open the live demo. Everything here is simulated.',
  'Sending money home':
    'Enter the amount in UAE dirhams (AED). The estimate shows what your family would receive in Indian rupees (INR) by UPI. The fee is shown separately. No money moves.',
  'Funding an invoice':
    'Enter the amount an overseas buyer owes your business in rupees. The funding estimate subtracts the 1.5% fee. No credit is issued.',
  'How to use the simulator':
    'Keep the example amounts or type your own. Select Run simulation to see how much money can be paid locally. The fees below compare the full transfer from the UAE, not the invoice. No money moves.',
  'How local matching works':
    'A sender in Dubai pays AED through Aani. An Indian business pays INR through UPI or NEFT. Paytm uses the AED to pay the Dubai vendor and the INR to pay the family by UPI. The oldest waiting payment is matched first (FIFO). Neither payment uses SWIFT.',
  'Treasury buffer':
    'When the two amounts differ, Paytm’s reserve covers the gap in the local currency. We show its value in rupees. Equal amounts need no reserve.',
  'How fees are compared':
    'We convert the AED transfer to rupees at the simulated rate. We multiply that same amount by each fee rate, round to the nearest paise and subtract the Paytm fee to show savings. The invoice affects the match, not these fees.',
}
type Note = keyof typeof notes
export type Session = {
  routes: Corridor[]
  simulation: { currency: string; amounts: string[] } | null
}
export default function App({ session: { routes: corridors, simulation } }: { session: Session }) {
  const [user, setUser] = useState(currentPersona)
  const [menu, setMenu] = useState(false)
  const start = Number(
    sessionStorage.getItem('mesh:market') ??
      user?.home ??
      Math.max(
        0,
        corridors.findIndex((c) => c.currency === simulation?.currency),
      ),
  )
  const [, reload] = useState(0)
  const refresh = () => reload((x) => x + 1)
  const wallet = readWallet(user, corridors)
  const [useFunds, fund] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [failure, setFailure] = useState(false)
  const [slow, setSlow] = useState(false)
  const pending = useRef(Promise.resolve())
  function queue<T>(operation: () => Promise<T>) {
    const job = pending.current.then(operation)
    pending.current = job.then(
      () => {},
      () => {},
    )
    return job
  }

  const [page, setPage] = useState(location.hash)
  useEffect(() => {
    const navigate = () => {
      dialog.current?.close()
      setMenu(false)
      setPage(location.hash)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])
  const demo = page === '#demo'
  const help =
    page === '#jury'
      ? 'Jury walkthrough'
      : page === '#savings'
        ? 'Annual savings'
        : page === '#wallet' || page === '#statement'
          ? 'Using the wallet'
          : page === '#dashboard'
            ? 'Reading the dashboard'
            : page === '#login'
              ? 'Demo profiles'
              : demo
                ? 'How to use the simulator'
                : page === '#send'
                  ? 'Sending money home'
                  : page === '#business'
                    ? 'Funding an invoice'
                    : 'Choose a starting point'
  const [index, setIndex] = useState(start)
  const [reduced, setReduced] = useState(() =>
    sessionStorage.getItem('mesh:reduced') === null
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : sessionStorage.getItem('mesh:reduced') === 'true',
  )
  const corridor = corridors[index]
  const { name, currency, rate, rail, floating, credit } = corridor
  const [amounts, setAmounts] = useState(
    simulation?.currency === currency ? simulation.amounts : corridor.amounts,
  )
  const [stage, setStage] = useState('Preview')
  const [example, setExample] = useState(0)
  const [note, setNote] = useState<Note>('How to use the simulator')
  const dialog = useRef<HTMLDialogElement>(null)
  const [foreign, invoice] = amounts.map(parse)
  const { transfer, reserve, matched, gap, fees, swift, legacy } = calculate(
    foreign,
    invoice,
    corridor,
  )
  const activeFunds = Boolean(user && useFunds)
  const debit = foreign + Math.round((foreign * corridor.feeBps) / 10000)
  const insufficient = activeFunds && wallet.balance[currency] < debit
  const funds = user ? { markets: corridors, market: corridor, user, wallet, refresh } : null
  const valid = Boolean(transfer && invoice)
  const explanation =
    note === 'Treasury buffer' && floating
      ? `The reserve covers the payment gap plus ${rupees(reserve)} for exchange-rate changes (simulated: 1% of the transfer, rounded up to a paise). This is not a fee. Unlike AED, ${currency} can move against the dollar.`
      : notes[note]
          .replaceAll('UAE dirhams (AED)', currency)
          .replaceAll('the UAE', index ? name : 'the UAE')
          .replaceAll('Dubai', index ? name : 'Dubai')
          .replaceAll('AED', currency)
          .replaceAll('Aani', rail)
  function selectCorridor(next: number) {
    sessionStorage.setItem('mesh:market', String(next))
    fund(false)
    setIndex(next)
    setExample(0)
    update(corridors[next].amounts)
  }
  const running = stage === 'FX shield' || stage === 'Matching' || stage === 'Paying locally',
    done = stage === 'Complete'
  const paying = stage === 'Paying locally' || done
  useEffect(() => {
    if (!running) return
    const match = floating ? setTimeout(() => setStage('Matching'), 450) : undefined
    const pay = setTimeout(() => setStage('Paying locally'), 700)
    let active = true
    const finish = setTimeout(() => setSlow(true), 1600)
    let finishDelay: ReturnType<typeof setTimeout>
    const end = setTimeout(async () => {
      const began = performance.now()
      try {
        const saved = await queue(() => send('simulate', currency, { foreign, invoice }))
        if (!active) return
        if (saved.swift !== swift || saved.legacy !== legacy || saved.gap !== gap)
          throw Error('Quote changed')
        finishDelay = setTimeout(
          () => {
            try {
              if (user && activeFunds) {
                record(
                  user,
                  corridors,
                  'Simulation',
                  { [currency]: -debit, INR: transfer },
                  undefined,
                  cash(currency, debit - foreign),
                )
                refresh()
                fund(false)
              }
              setStage('Complete')
            } catch {
              setFailure(true)
              setStage('Preview')
            }
          },
          Math.max(0, 1000 - performance.now() + began),
        )
      } catch {
        if (active) {
          setFailure(true)
          setStage('Preview')
        }
      }
    }, 400)
    return () => {
      clearTimeout(match)
      clearTimeout(pay)
      active = false
      clearTimeout(end)
      clearTimeout(finishDelay)
      clearTimeout(finish)
      setSlow(false)
    }
  }, [running, floating])
  function update(next: string[]) {
    setFailure(false)
    setAmounts(next)
    setStage('Preview')
  }
  function show(title: Note) {
    setNote(title)
    dialog.current?.showModal()
  }
  const info = (title: Note) => (
    <button className="info" aria-label={title} onClick={() => show(title)}>
      <Info size={15} />
    </button>
  )

  function enter(profile: Persona | null) {
    choosePersona(profile)
    setMenu(false)
    setUser(profile)
    selectCorridor(profile?.home ?? index)
    location.hash = profile
      ? page === '#wallet' || page === '#statement'
        ? page
        : profile.role === 'NRI'
          ? 'send'
          : 'business'
      : 'home'
  }
  const result = (n: number) => (valid ? rupees(n) : '—')
  return (
    <div className="mesh" data-reduced={reduced} data-market={corridor.flag}>
      <header>
        <div className="wrap flex items-center justify-between">
          <div className="flex items-center">
            <span className="brand">
              pay<b>tm</b>
            </span>
            <span className="product">Liquidity Mesh</span>
          </div>
          <div className="flex items-center gap-6">
            <span className="sim">
              <i />
              Simulated
            </span>
            <button className="outlineBtn" onClick={() => show(help)}>
              <CircleHelp size={18} />
              Help
            </button>
          </div>
        </div>
      </header>
      {page === '#jury' ? (
        <Jury key={currency} market={corridor} />
      ) : page === '#savings' ? (
        <Savings key={currency + generation} market={corridor} />
      ) : page === '#dashboard' ? (
        <Dashboard key={currency + generation} market={corridor} member={!!user} />
      ) : funds && page === '#business' ? (
        <Business key={currency + user?.id + generation} {...funds} />
      ) : funds && page === '#send' ? (
        <Transfer key={currency + user?.id + generation} {...funds} />
      ) : funds && (page === '#wallet' || page === '#statement') ? (
        <WalletView key={currency + page + generation} {...funds} page={page} />
      ) : page === '#login' || page === '#wallet' || page === '#statement' ? (
        <>
          {page !== '#login' && (
            <p className="guestRoute">Choose a demo profile to open your wallet.</p>
          )}
          <Login markets={corridors} index={index} enter={enter} />
        </>
      ) : !demo ? (
        <Home key={currency + generation} page={page} corridor={corridor} />
      ) : (
        <main className="wrap">
          <div className="intro flex justify-between items-center">
            <div>
              <h1>Corridor simulator</h1>
              <p>
                {index
                  ? `${rail} + UPI · ${credit} · Simulated`
                  : 'Aani + UPI · See how two local payments replace an international transfer.'}
              </p>
            </div>
            <div className="flex items-center gap-5">
              <button
                className="reset"
                onClick={() => {
                  update(corridor.amounts)
                  setExample(0)
                }}
              >
                <RotateCcw size={16} />
                Reset
              </button>
              <button
                className="outlineBtn example"
                onClick={() => {
                  update(sample(corridor, example))
                  setExample(example + 1)
                }}
              >
                <Shuffle size={17} />
                Try an example
              </button>
            </div>
          </div>
          <div className="topGrid">
            <form
              className="card inputs"
              onSubmit={(e) => {
                e.preventDefault()
                setFailure(false)
                if (valid && !running && !insufficient)
                  setStage(floating ? 'FX shield' : 'Matching')
              }}
            >
              <div className="flex justify-between items-baseline">
                <h2>Payment amounts</h2>
                {user && (
                  <label className="flex gap-2">
                    <input
                      type="checkbox"
                      disabled={running}
                      checked={useFunds}
                      onChange={(e) => fund(e.target.checked)}
                    />
                    Use my wallet
                  </label>
                )}
              </div>
              {amounts.map((value, i) => (
                <div className="field" key={i}>
                  {i === 1 && (
                    <div className="rate">
                      <ArrowDownUp size={15} />
                      {quote(corridor)} <span>· Simulated rate</span>
                    </div>
                  )}
                  <label htmlFor={'money' + i}>
                    {i ? 'Indian business invoice' : `Transfer from ${index ? name : 'the UAE'}`}
                  </label>
                  <div className={'amount ' + (!(i ? invoice : transfer) ? 'invalid' : '')}>
                    <input
                      id={'money' + i}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-invalid={!(i ? invoice : transfer)}
                      aria-describedby={!(i ? invoice : transfer) ? 'error' + i : undefined}
                      value={value}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) =>
                        update(amounts.map((a, j) => (i === j ? e.target.value : a)))
                      }
                      onBlur={() => {
                        if (parse(value))
                          setAmounts(amounts.map((a, j) => (j === i ? format(parse(a) / 100) : a)))
                      }}
                    />
                    <span className={'flag ' + (i ? 'india' : corridor.flag)} />
                    {i ? 'INR' : currency}
                  </div>
                  {!(i ? invoice : transfer) && (
                    <small id={'error' + i} role="alert">
                      {!i && foreign && !transfer
                        ? 'Enter at least 1 IDR.'
                        : !value.trim()
                          ? 'Enter an amount to continue.'
                          : Number(value.replaceAll(',', '')) > 999999999
                            ? 'Try a smaller amount (up to 999,999,999).'
                            : 'Use a positive amount with up to two decimal places.'}
                    </small>
                  )}
                </div>
              ))}
              {activeFunds && (
                <div className="muted mt-3 text-sm">
                  {insufficient ? (
                    <span>
                      Not enough {currency}.{' '}
                      <a className="underline" href="#wallet">
                        Add money
                      </a>
                    </span>
                  ) : (
                    `Debit ${cash(currency, debit)} incl. fee · Credit ${rupees(transfer)}`
                  )}
                </div>
              )}
              <button className="run" disabled={!valid || running || insufficient}>
                <span>
                  {running ? 'Running simulation…' : done ? 'Run again' : 'Run simulation'}
                </span>
                {done ? <RotateCcw size={19} /> : <ArrowRight size={20} />}
              </button>
            </form>
            <section className={'network ' + (running ? 'running' : '')}>
              <div className="flex items-center justify-between">
                <h2>Local matching {info('How local matching works')}</h2>
                <span className="badge" role="status">
                  {done ? <Check size={15} /> : <i />}
                  {!valid ? 'Waiting for amounts' : slow ? 'Saving…' : stage}
                </span>
              </div>
              <div className="visual">
                <City />
                <div className="hub">
                  <ArrowLeftRight size={34} strokeWidth={2.4} />
                </div>
                {[`${name} pool`, 'India pool'].map((name, i) => (
                  <div className={'pool pool' + i} key={name}>
                    <strong>{paying ? (i ? 'Family receives' : 'Vendor receives') : name}</strong>
                    <div>
                      {!valid
                        ? '—'
                        : i
                          ? rupees(paying ? transfer : invoice)
                          : currency +
                            ' ' +
                            format(paying ? invoice / (rate * 100) : foreign / 100)}
                    </div>
                  </div>
                ))}
              </div>
              <div key={stage} className="caption" aria-live="polite">
                {running ? (
                  stage === 'FX shield' ? (
                    'FX shield · Holding the simulated rate for 60 seconds'
                  ) : stage === 'Matching' ? (
                    'Matching oldest payments first (FIFO)…'
                  ) : (
                    `Paying the vendor in ${currency} and the family in INR…`
                  )
                ) : done ? (
                  `Vendor paid in ${currency} · Family paid in INR · No SWIFT`
                ) : (
                  <>
                    <Zap size={15} fill="currentColor" />
                    {floating
                      ? `FX shield first · AED is pegged. ${currency} moves, so we hold 1% extra (simulated).`
                      : 'Local payouts only · No SWIFT'}
                  </>
                )}
              </div>
              <div
                className={gap >= 10000000000 || matched >= 10000000000 ? 'stats large' : 'stats'}
              >
                <div>
                  <span>
                    <Layers />
                    Matched amount
                  </span>
                  <strong>{result(matched)}</strong>
                </div>
                <div>
                  <span>
                    <ShieldCheck />
                    Treasury buffer {info('Treasury buffer')}
                  </span>
                  <strong>{result(gap)}</strong>
                </div>
                <div>
                  <span>
                    <Clock3 />
                    Delivery time
                  </span>
                  <strong>{valid ? '1.4 sec' : '—'}</strong>
                </div>
              </div>
            </section>
          </div>
          <section className="card comparison">
            <div className="chart">
              <div className="chartHeading">
                <h2>Fee comparison {info('How fees are compared')}</h2>
                <span>
                  {valid ? `On a ${rupees(transfer)} transfer` : 'Enter both amounts to compare'}
                </span>
              </div>
              <div key={running ? 'run' : 'quote'}>
                {['Paytm Liquidity Mesh', 'Traditional SWIFT', 'Legacy remit wallet'].map(
                  (name, i) => (
                    <div key={name} className={'row r' + i}>
                      <div>{name}</div>
                      <span>{['0.40%', '4.20%', '6.36%'][i]}</span>
                      <div className="track">
                        <div style={{ width: valid ? [40, 420, 636][i] / 6.36 + '%' : '0%' }} />
                      </div>
                      <b>{result(fees[i])}</b>
                      <span className="speed">{['1.4 sec', '3–5 days', '2–4 days'][i]}</span>
                    </div>
                  ),
                )}
              </div>
            </div>
            <aside>
              <div className="flex items-center gap-2">
                <TrendingDown size={20} />
                {index ? 'Simulated savings' : 'You save with Paytm'}
              </div>
              <strong>
                {result(swift)}
                {!index && valid && transfer === 50000000 ? '+' : ''}
              </strong>
              <p>{result(swift)} vs SWIFT</p>
              <p>{result(legacy)} vs legacy wallet</p>
            </aside>
          </section>
        </main>
      )}
      {failure && (
        <div
          role="alert"
          className="fixed bottom-4 left-1/2 z-20 flex -translate-x-1/2 gap-4 rounded-xl bg-slate-900 px-6 py-4 text-white"
        >
          Couldn’t save the simulation.
          <button
            onClick={() => {
              setFailure(false)
              setStage(floating ? 'FX shield' : 'Matching')
            }}
          >
            Retry
          </button>
        </div>
      )}
      <div
        className="account"
        onKeyDown={(e) => {
          if (e.key === 'Escape') setMenu(false)
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false)
        }}
      >
        {user ? (
          <>
            <a href="#wallet" className="walletLink">
              <WalletCards size={18} />
              {cash(currency, wallet.balance[currency])}
            </a>
            <button
              className="avatar"
              aria-expanded={menu}
              aria-label="Profile"
              onClick={() => setMenu(!menu)}
            >
              {user.name.slice(0, 2).toUpperCase()}
            </button>
            {menu && (
              <div className="dropdown">
                <strong>{user.name}</strong>
                <a href="#wallet">Wallet · {cash(currency, wallet.balance[currency])}</a>
                <span>
                  {user.role} · {name} ↔ India
                </span>
                <a href="#dashboard">Dashboard</a>
                <button onClick={() => enter(null)}>Log out</button>
              </div>
            )}
          </>
        ) : (
          <a className="profileLink" href="#login">
            Log in
          </a>
        )}
      </div>
      <Nav page={page} />
      <CorridorControls
        corridors={corridors}
        reset={async () => {
          update(corridor.amounts)
          await queue(() => send('resetDemoData', currency))
          clearDemo()
          selectCorridor(0)
          setGeneration((g) => g + 1)
        }}
        index={index}
        choose={selectCorridor}
        reduced={reduced}
        toggle={() => {
          sessionStorage.setItem('mesh:reduced', String(!reduced))
          setReduced(!reduced)
        }}
      />
      <dialog
        ref={dialog}
        aria-labelledby="note"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close()
        }}
      >
        <div>
          <div className="flex items-center justify-between gap-4">
            <h2 id="note">{note}</h2>
            <button aria-label="Close" onClick={() => dialog.current?.close()}>
              <X />
            </button>
          </div>
          <p>{explanation}</p>
        </div>
      </dialog>
    </div>
  )
}
