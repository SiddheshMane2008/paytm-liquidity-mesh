import { getPayload } from 'payload'
import config from '../src/payload.config'
import { reconcileAll } from '../src/lib/ledger-service'

async function main() {
  const payload = await getPayload({ config })
  const report = await reconcileAll(payload)
  console.log(JSON.stringify(report, null, 2))
  await payload.destroy()
  process.exit(report.ok ? 0 : 1)
}

main().catch((err) => {
  console.error('Reconcile failed:', err instanceof Error ? err.message : err)
  process.exit(1)
})
