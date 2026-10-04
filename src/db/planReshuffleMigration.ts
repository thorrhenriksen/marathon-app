// Versioned, one-off plan regenerations for existing installs. Each version
// step regenerates a fixed set of future weeks from the static seed (see
// lib/planReconcile.ts for exactly what is and isn't touched). Fresh installs
// seed straight from the current static plan and start at the latest version.
//
//   v2 — calf-injury reshuffle (2026-10-04): week 7 stays base-shaped, the
//        cutback slides to week 8, the aerobic phase starts at week 9 and is
//        one week shorter. Weeks 7–17 regenerate (running + strength).
//
// Guard and mutations share one Dexie transaction, so concurrent invocations
// (StrictMode double effects, several tabs) serialize and the second no-ops.

import { db } from './db'
import { generatePlan } from './seed'
import { generateStrengthSessions } from '../lib/strengthSchedule'
import { reconcilePlanWeeks } from '../lib/planReconcile'
import { todayISO } from '../lib/dates'
import { PLAN_VERSION_STEPS, RUN_PLAN_VERSION } from './weekPlan'

export async function runPlanReshuffleMigration(today = todayISO()): Promise<void> {
  await db.transaction('rw', db.settings, db.sessions, db.weeks, db.timeOffAdjustments, async () => {
    const settings = await db.settings.get('settings')
    const from = settings?.runPlanVersion ?? 1
    if (!settings || from >= RUN_PLAN_VERSION) return

    const weeksToRegenerate = [
      ...new Set(PLAN_VERSION_STEPS.filter((step) => step.version > from).flatMap((step) => step.weeks)),
    ]
    const { sessions, weeks } = generatePlan()
    const result = reconcilePlanWeeks({
      existing: await db.sessions.toArray(),
      existingWeeks: await db.weeks.toArray(),
      generated: [...sessions, ...generateStrengthSessions()],
      generatedWeeks: weeks,
      weeksToRegenerate,
      adjustments: await db.timeOffAdjustments.toArray(),
      today,
    })
    await db.sessions.bulkDelete(result.deleteIds)
    await db.sessions.bulkAdd(result.add)
    await db.weeks.bulkPut(result.weeks)
    await db.settings.update('settings', { runPlanVersion: RUN_PLAN_VERSION })
  })
}
