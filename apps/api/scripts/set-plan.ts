/**
 * Operator tool: put a company on a plan by hand (Enterprise deals, bank transfers, extending a trial).
 * Same as the platform console's "Set plan".
 *   npx tsx scripts/set-plan.ts <ORG_CODE> ENTERPRISE
 *   npx tsx scripts/set-plan.ts <ORG_CODE> STARTER|GROWTH <paid-until YYYY-MM-DD> [MONTHLY|YEARLY]
 *   npx tsx scripts/set-plan.ts <ORG_CODE> TRIAL <trial-ends YYYY-MM-DD>
 */
import { prisma } from '../src/lib/prisma.js';
import { PLATFORM_PLANS, setPlan } from '../src/services/platform.js';

const [code, plan, until, cycle] = process.argv.slice(2);
if (!code || !(PLATFORM_PLANS as readonly string[]).includes(plan ?? '')) {
  console.error(`Usage: set-plan.ts <ORG_CODE> <${PLATFORM_PLANS.join('|')}> [YYYY-MM-DD] [MONTHLY|YEARLY]`);
  process.exit(1);
}
const org = await prisma.organisation.findUnique({ where: { code } });
if (!org) {
  console.error(`No company with code ${code}`);
  process.exit(1);
}
try {
  await setPlan(prisma, org.id, { plan: plan as (typeof PLATFORM_PLANS)[number], until: until ?? null, cycle: cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY' }, 'the operator (command line)');
  console.log(`${org.name} (${code}) is now on ${plan}${until ? ` until ${until}` : ''}.`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
await prisma.$disconnect();
