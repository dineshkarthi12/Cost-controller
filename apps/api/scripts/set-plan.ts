/**
 * Operator tool: put a company on a plan by hand (Enterprise deals, bank transfers, extending a trial).
 *   npx tsx scripts/set-plan.ts <ORG_CODE> ENTERPRISE
 *   npx tsx scripts/set-plan.ts <ORG_CODE> STARTER|GROWTH <paid-until YYYY-MM-DD> [MONTHLY|YEARLY]
 *   npx tsx scripts/set-plan.ts <ORG_CODE> TRIAL <trial-ends YYYY-MM-DD>
 * The change is written to the company's audit trail.
 */
import { prisma } from '../src/lib/prisma.js';

const [code, plan, date, cycle] = process.argv.slice(2);
const PLANS = ['TRIAL', 'STARTER', 'GROWTH', 'ENTERPRISE', 'STANDARD'];
if (!code || !plan || !PLANS.includes(plan) || ((plan === 'TRIAL' || plan === 'STARTER' || plan === 'GROWTH') && !/^\d{4}-\d{2}-\d{2}$/.test(date ?? ''))) {
  console.error('Usage: set-plan.ts <ORG_CODE> <TRIAL|STARTER|GROWTH|ENTERPRISE|STANDARD> [YYYY-MM-DD] [MONTHLY|YEARLY]');
  process.exit(1);
}
const end = date ? new Date(`${date}T23:59:59+05:30`) : null;
const org = await prisma.organisation.findUnique({ where: { code } });
if (!org) {
  console.error(`No company with code ${code}`);
  process.exit(1);
}
const data =
  plan === 'TRIAL'
    ? { plan, trialEndsAt: end }
    : plan === 'STARTER' || plan === 'GROWTH'
      ? { plan, currentPeriodEnd: end, subscriptionStatus: 'ACTIVE', billingCycle: cycle === 'YEARLY' ? 'YEARLY' : 'MONTHLY' }
      : { plan };
await prisma.organisation.update({ where: { id: org.id }, data });
await prisma.auditEvent.create({ data: { orgId: org.id, actorId: null, action: 'PLAN_CHANGED', entityType: 'organisation', entityId: org.id, summary: `Plan set by the operator: ${plan}${end ? ` until ${date}` : ''}` } });
console.log(`${org.name} (${code}) is now on ${plan}${end ? ` until ${date}` : ''}.`);
await prisma.$disconnect();
