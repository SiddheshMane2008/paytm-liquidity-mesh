'use client'
import { useEffect, useState } from 'react'
import App, { type Session } from '@/mesh/App'
export default function Page() {
  const [data, setData] = useState<Session>(),
    [failed, setFailed] = useState(false),
    [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)
    let active = true
    fetch('/mesh-api', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw Error()
        const session = await response.json()
        if (active) setData(session)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
      .finally(() => clearTimeout(timeout))
    return () => {
      active = false
      clearTimeout(timeout)
      controller.abort()
    }
  }, [attempt])
  if (data) return <App session={data} />
  return (
    <main className="grid min-h-screen place-content-center bg-sky-50 text-center text-blue-950">
      <strong className="text-xl">Paytm Liquidity Mesh</strong>
      <p role="status" className="mt-3">
        {failed
          ? 'We couldn’t load the demo. Check your connection.'
          : 'Loading your simulated corridors…'}
      </p>
      {failed && (
        <button
          className="mx-auto mt-4 rounded-lg bg-sky-700 px-5 py-2 text-white"
          onClick={() => {
            setFailed(false)
            retry((n) => n + 1)
          }}
        >
          Retry
        </button>
      )}
    </main>
  )
}
