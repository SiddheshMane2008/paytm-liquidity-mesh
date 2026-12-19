import { getPayload } from 'payload'
import config from '../src/payload.config'
import { seedDatabase } from '../src/lib/seed-service'

async function main() {
  const payload = await getPayload({ config })
  const summary = await seedDatabase(payload)
  console.log(JSON.stringify({ ok: true, action: 'seed', ...summary }, null, 2))
  await payload.destroy()
  process.exit(0)
}

main().catch((err) => {
  console.error('Seed failed:', err instanceof Error ? err.message : err)
  process.exit(1)
})
