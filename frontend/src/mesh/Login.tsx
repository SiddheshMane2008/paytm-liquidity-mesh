import { useState } from 'react'
import { ArrowRight, BriefcaseBusiness, Send, Eye, EyeOff, ShieldCheck, Check } from 'lucide-react'
import { demoUser, demoProfile, type Persona } from './demo'
import City from './City'
import type { Corridor } from './corridors'
export default function Login({
  index,
  markets,
  enter,
}: {
  index: number
  markets: Corridor[]
  enter: (p: Persona | null) => void
}) {
  const [mode, change] = useState('Log in'),
    [error, warn] = useState(''),
    [visible, reveal] = useState(false),
    [busy, wait] = useState(false),
    [step, advance] = useState(0),
    [role, pick] = useState<Persona['role']>('NRI'),
    [name, rename] = useState(''),
    [email, address] = useState(''),
    [home, select] = useState(index),
    [strong, hint] = useState(false)
  function switchTo(m: string) {
    change(m)
    warn('')
    advance(0)
    hint(false)
    reveal(false)
  }
  const signup = mode === 'Sign up',
    forgot = mode === 'Forgot password',
    ready = mode === 'Reset simulated'
  const tasks = ['Check your demo name', 'Confirm your role', 'Confirm your home corridor']
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    warn('')
    if (busy) return
    if (signup && name.trim().length < 2)
      return warn('Choose a made-up name with at least two letters.')
    if (!/^[\w.+-]+@example\.(com|org|net)$/i.test(email.trim()))
      return warn('Use a fictional email like alex@example.com.')
    if (forgot) return switchTo('Reset simulated')
    if (!step && !strong) return warn('Try eight or more characters with a number and a letter.')
    if (signup && step < 3) {
      advance(step + 1)
      return
    }
    wait(true)
    setTimeout(() => {
      try {
        enter(demoProfile(email, signup ? { name: name.trim(), role, home } : undefined))
      } catch (err) {
        warn(err instanceof Error ? err.message : 'Try again.')
        wait(false)
      }
    }, 200)
  }
  return (
    <main className="desk authGrid">
      <section className="card midnight authArt">
        <span className="eyebrow">PAYTM LIQUIDITY MESH</span>
        <h1>Welcome to the demo</h1>
        <p>Try either side of a local payment. No setup needed.</p>
        <div className="authCity">
          <City />
        </div>
        {(['NRI', 'Business'] as const).map((r) => (
          <button
            key={r}
            disabled={busy}
            className="persona"
            onClick={() => enter(demoUser(r, index))}
          >
            {r === 'NRI' ? <Send /> : <BriefcaseBusiness />}
            {demoUser(r, index).name}
            <ArrowRight className="ml-auto" />
          </button>
        ))}
        <a className="guest" href="#home" onClick={() => enter(null)}>
          Continue as guest →
        </a>
      </section>
      <form className="card formBox" onSubmit={submit} noValidate>
        <span className="eyebrow">
          <ShieldCheck size={17} />
          Demo login - no real data
        </span>
        <h2>{step ? `Simulated KYC · ${step} of 3` : mode}</h2>
        {step ? (
          <>
            <p>Simulated - no documents needed</p>
            <div className="summary">
              <strong>{tasks[step - 1]}</strong>
              <h2>{[name, role, markets[home].name + ' ↔ India'][step - 1]}</h2>
              <p>This is a practice identity check only.</p>
            </div>
          </>
        ) : ready ? (
          <p>
            <Check />
            No email sent. You can use any sample password that meets the hint for this demo
            profile.
          </p>
        ) : (
          <>
            {signup && (
              <label>
                Demo name
                <input
                  placeholder="Alex"
                  value={name}
                  maxLength={38}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
            )}
            <label>
              Demo email
              <input
                type="email"
                autoComplete="off"
                placeholder="alex@example.com"
                value={email}
                onChange={(e) => address(e.target.value)}
                maxLength={80}
              />
            </label>
            {!forgot && (
              <>
                <div className="relative">
                  <label>
                    Sample password
                    <input
                      autoComplete="new-password"
                      type={visible ? 'text' : 'password'}
                      onChange={(e) => hint(/^(?=.*[a-z])(?=.*\d).{8,}$/i.test(e.target.value))}
                    />
                  </label>
                  <button
                    className="eye"
                    type="button"
                    aria-label={visible ? 'Hide password' : 'Show password'}
                    onClick={() => reveal(!visible)}
                  >
                    {visible ? <EyeOff /> : <Eye />}
                  </button>
                </div>
                <small>
                  {strong ? 'Looks good' : '8+ characters, a letter and a number'} · Demo only, not
                  saved or checked against an account.
                </small>
              </>
            )}
            {signup && (
              <div className="grid grid-cols-2 gap-3">
                <label>
                  I want to
                  <select value={role} onChange={(e) => pick(e.target.value as Persona['role'])}>
                    <option value="NRI">Send money home</option>
                    <option value="Business">Fund my business</option>
                  </select>
                </label>
                <label>
                  Home corridor
                  <select value={home} onChange={(e) => select(+e.target.value)}>
                    {markets.map((m, i) => (
                      <option key={i} value={i}>
                        {m.name} ↔ India
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </>
        )}
        {error && <div role="alert">{error}</div>}
        {!ready && (
          <button className="run" disabled={busy}>
            {busy
              ? 'Opening…'
              : step === 3
                ? 'Finish sign up'
                : step
                  ? 'Confirm and continue'
                  : forgot
                    ? 'Simulate reset'
                    : signup
                      ? 'Continue to checks'
                      : 'Log in'}
            <ArrowRight />
          </button>
        )}
        <div className="flex justify-between mt-4">
          <button type="button" onClick={() => switchTo(mode === 'Log in' ? 'Sign up' : 'Log in')}>
            {mode === 'Log in' ? 'Sign up' : 'Log in'}
          </button>
          {mode === 'Log in' && (
            <button type="button" onClick={() => switchTo('Forgot password')}>
              Forgot password?
            </button>
          )}
          {step > 0 && (
            <button
              type="button"
              onClick={() => {
                advance(0)
                hint(false)
                warn('')
              }}
            >
              Edit details
            </button>
          )}
        </div>
      </form>
    </main>
  )
}
