import { closePool } from '../src/lib/db'
import { DEMO_PASSWORD, otherTenantUser } from '../src/lib/seed/demo-data'
import { DEMO_WORKSPACES, seedDemo } from '../src/lib/seed/seed'

try {
  await seedDemo()
  console.log('\nDemo accounts (password for all: %s)', DEMO_PASSWORD)
  for (const ws of DEMO_WORKSPACES) {
    console.log(`  "${ws.name}"`)
    for (const u of ws.users) console.log(`    ${u.role.padEnd(7)} ${u.email}`)
    for (const g of ws.guests) console.log(`    ${g.role.padEnd(7)} ${g.key} (member of several workspaces)`)
  }
  console.log(`  "${otherTenantUser.workspace}"\n    owner   ${otherTenantUser.email}`)
} finally {
  await closePool()
}
