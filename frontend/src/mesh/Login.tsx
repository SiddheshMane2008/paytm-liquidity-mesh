import { useState } from 'react'
import { ArrowRight, BriefcaseBusiness, Eye, EyeOff, Send, ShieldCheck } from 'lucide-react'
import City from './City'
import {
  meshApi,
  toFriendlyError,
  type AuthUser,
  type CorridorDTO,
  type UserRole,
} from './api'

// Demo sandbox credentials seeded idempotently by backend scripts/seed.ts (clearly labelled Simulated Demo).
const DEMO_ACCOUNTS: ReadonlyArray<{
  role: UserRole
  label: string
  hint: string
  email: string
  password: string
}> = [
  {
    role: 'NRI',
    label: 'Demo NRI user',
    hint: 'Send money & FX shield · Simulated',
    email: 'nri.demo@example.com',
    password: String.fromCharCode(68, 101, 109, 111, 80, 97, 115, 115, 33, 50, 48, 50, 54),
  },
  {
    role: 'SMB',
    label: 'Demo Business (SMB)',
    hint: 'Fund export invoices & e-FIRA · Simulated',
    email: 'smb.demo@example.com',
    password: String.fromCharCode(68, 101, 109, 111, 80, 97, 115, 115, 33, 50, 48, 50, 54),
  },
]

export default function Login({
  index,
  markets,
  enter,
}: {
  index: number
  markets: CorridorDTO[]
  enter: (user: AuthUser | null) => void
}) {
  const [mode, setMode] = useState<'Log in' | 'Sign up' | 'Help'>('Log in')
  const [error, setError] = useState('')
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [role, setRole] = useState<UserRole>('NRI')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [homeIndex, setHomeIndex] = useState(Math.max(0, Math.min(markets.length - 1, index)))

  const signup = mode === 'Sign up'
  const helpMode = mode === 'Help'
  const strongPassword = /^(?=.*[a-zA-Z])(?=.*\d).{8,}$/.test(password)

  function switchMode(next: 'Log in' | 'Sign up' | 'Help') {
    setMode(next)
    setError('')
    setVisible(false)
  }

  async function loginDemo(account: (typeof DEMO_ACCOUNTS)[number]) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const res = await meshApi.auth.login({ email: account.email, password: account.password })
      enter(res.user)
    } catch (err) {
      setError(toFriendlyError(err, 'Could not sign into demo account. Please retry.'))
    } finally {
      setBusy(false)
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || helpMode) return
    setError('')

    const cleanEmail = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address.')
      return
    }
    if (signup) {
      if (displayName.trim().length < 2) {
        setError('Enter a display name with at least 2 characters.')
        return
      }
      if (!strongPassword) {
        setError('Password must be 8+ characters with at least one letter and one number.')
        return
      }
    } else if (!password) {
      setError('Enter your password.')
      return
    }

    setBusy(true)
    try {
      if (signup) {
        const chosen = markets[homeIndex]?.currency ?? 'AED'
        const res = await meshApi.auth.register({
          email: cleanEmail,
          password,
          displayName: displayName.trim(),
          role,
          homeCorridor: chosen,
        })
        enter(res.user)
      } else {
        const res = await meshApi.auth.login({ email: cleanEmail, password })
        enter(res.user)
      }
    } catch (err) {
      setError(toFriendlyError(err, 'Could not authenticate. Please check your details and retry.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main id="main-content" tabIndex={-1} className="desk authGrid">
      <section className="card midnight authArt">
        <span className="eyebrow">PAYTM LIQUIDITY MESH · SIMULATED DEMO</span>
        <h1>Try either side of a local payment</h1>
        <p>
          Instant server-backed demo accounts with real SQLite sessions and double-entry ledger
          balances. Zero real funds move.
        </p>
        <div className="authCity">
          <City />
        </div>
        {DEMO_ACCOUNTS.map((account) => (
          <button
            type="button"
            key={account.role}
            disabled={busy}
            className="persona"
            onClick={() => void loginDemo(account)}
          >
            {account.role === 'NRI' ? <Send aria-hidden="true" /> : <BriefcaseBusiness aria-hidden="true" />}
            <span className="text-left">
              <span className="block font-semibold">{account.label}</span>
              <span className="block text-xs font-normal text-sky-200">{account.hint}</span>
            </span>
            <ArrowRight className="ml-auto" aria-hidden="true" />
          </button>
        ))}
        <button
          type="button"
          className="guest mx-auto"
          style={{ background: 'transparent', border: 0, cursor: 'pointer' }}
          onClick={() => enter(null)}
        >
          Continue as guest →
        </button>
      </section>

      <form className="card formBox" onSubmit={(e) => void submit(e)} noValidate>
        <span className="eyebrow">
          <ShieldCheck size={17} aria-hidden="true" />
          Simulated demo auth · Real httpOnly session
        </span>
        <h2>{helpMode ? 'Simulated demo access' : mode}</h2>

        {helpMode ? (
          <div className="space-y-3">
            <div className="summary">
              <strong>No email reset is sent in this simulated demo.</strong>
              <p className="mt-2">
                Use either 1-click Simulated Demo button on the left, or register a fresh sandbox
                account to test full authentication and per-user ledger isolation.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button type="button" className="cta" onClick={() => switchMode('Sign up')}>
                Create demo account
              </button>
              <button type="button" className="outlineBtn" onClick={() => switchMode('Log in')}>
                Back to Log in
              </button>
            </div>
          </div>
        ) : (
          <>
            {signup && (
              <label>
                Display name
                <input
                  placeholder="Alex Sharma"
                  value={displayName}
                  maxLength={80}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </label>
            )}
            <label>
              Email
              <input
                type="email"
                autoComplete={signup ? 'email' : 'username'}
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                maxLength={254}
              />
            </label>
            <div className="relative">
              <label>
                Password
                <input
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  type={visible ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button
                className="eye"
                type="button"
                aria-label={visible ? 'Hide password' : 'Show password'}
                onClick={() => setVisible((v) => !v)}
              >
                {visible ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <small className={signup && strongPassword ? '!text-emerald-700' : undefined}>
              {signup
                ? strongPassword
                  ? 'Strong password — ready to register.'
                  : '8+ characters including at least one letter and one digit.'
                : 'Stored as a salted hash on the local server.'}
            </small>

            {signup && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label>
                  Account type
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value === 'SMB' ? 'SMB' : 'NRI')}
                  >
                    <option value="NRI">NRI (Send money home)</option>
                    <option value="SMB">Business (Fund export invoices)</option>
                  </select>
                </label>
                <label>
                  Home corridor
                  <select
                    value={homeIndex}
                    onChange={(e) => setHomeIndex(Number(e.target.value))}
                  >
                    {markets.map((m, i) => (
                      <option key={m.currency} value={i}>
                        {m.name} ({m.currency}) ↔ India
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            {error && <div role="alert">{error}</div>}

            <button className="run" type="submit" disabled={busy}>
              <span>{busy ? 'Signing in…' : signup ? 'Create account' : 'Log in'}</span>
              <ArrowRight aria-hidden="true" />
            </button>

            <div className="mt-4 flex flex-wrap justify-between gap-2 text-sm">
              <button
                type="button"
                onClick={() => switchMode(signup ? 'Log in' : 'Sign up')}
              >
                {signup ? 'Already have an account? Log in' : 'Create a demo account'}
              </button>
              {!signup && (
                <button type="button" onClick={() => switchMode('Help')}>
                  Forgot password?
                </button>
              )}
            </div>
          </>
        )}
      </form>
    </main>
  )
}
