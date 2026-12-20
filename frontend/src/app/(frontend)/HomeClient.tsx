'use client'

import { useCallback, useEffect, useState } from 'react'
import App from '@/mesh/App'
import { meshApi, toFriendlyError, isAbortError, type AuthUser, type CorridorDTO, type FxMeta } from '@/mesh/api'

interface BootState {
  corridors: CorridorDTO[]
  fx: FxMeta
}

export default function HomeClient({ initialUser }: { initialUser: AuthUser | null }) {
  const [data, setData] = useState<BootState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const reload = useCallback(() => {
    setError(null)
    setAttempt((n) => n + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    meshApi
      .corridors(controller.signal)
      .then((corridorsRes) => {
        if (!active) return
        if (!corridorsRes.corridors || corridorsRes.corridors.length === 0) {
          setError('No payment corridors are available right now. Please retry.')
          return
        }
        setData({
          corridors: corridorsRes.corridors,
          fx: {
            source: corridorsRes.source,
            providerAsOf: corridorsRes.providerAsOf,
            fetchedAt: corridorsRes.fetchedAt,
            stale: corridorsRes.stale,
            cacheTtlSeconds: corridorsRes.cacheTtlSeconds,
            attributionLabel: corridorsRes.attributionLabel,
            attributionUrl: corridorsRes.attributionUrl,
            disclaimer: corridorsRes.disclaimer,
          },
        })
      })
      .catch((err) => {
        if (!active || isAbortError(err)) return
        setError(
          toFriendlyError(
            err,
            'We couldn’t load live corridors and FX rates. Please retry in a moment.',
          ),
        )
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [attempt])

  if (data) {
    return (
      <App
        corridors={data.corridors}
        initialFx={data.fx}
        initialUser={initialUser}
      />
    )
  }

  return (
    <main
      id="main-content"
      className="grid min-h-screen place-content-center bg-sky-50 px-6 text-center text-[#072452]"
    >
      <div className="mx-auto max-w-md rounded-2xl border border-sky-200 bg-white p-8 shadow-sm">
        <div className="text-2xl font-black tracking-tight text-[#002970]">
          pay<span className="text-[#00baf2]">tm</span>{' '}
          <span className="font-bold text-[#072452]">Liquidity Mesh</span>
        </div>
        <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-[#072452]">
          Simulated prototype · No real money moves
        </p>
        <p role={error ? 'alert' : 'status'} className="mt-4 text-sm text-slate-700">
          {error ?? 'Loading live corridors and indicative FX rates…'}
        </p>
        {!error && (
          <div className="mt-4 space-y-2" aria-hidden="true">
            <div className="mx-auto h-3 w-48 animate-pulse rounded bg-sky-100" />
            <div className="mx-auto h-3 w-36 animate-pulse rounded bg-sky-100" />
          </div>
        )}
        {error && (
          <button
            type="button"
            className="mx-auto mt-5 rounded-lg bg-[#00679e] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#00517d] focus-visible:outline focus-visible:outline-3 focus-visible:outline-[#139feb]"
            onClick={reload}
          >
            Retry
          </button>
        )}
      </div>
    </main>
  )
}
