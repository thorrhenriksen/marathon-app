// Pure reconciliation for regenerating selected future weeks of the plan
// (running and strength sessions plus week metadata) from the static seed.
//
// Only untouched plans dated today or later are replaced: status 'planned',
// no linked run, never completed, not moved, no injury variant, no guided
// progress, and not referenced by an active time-off adjustment. Weeks that
// an active time-off adjustment covers are skipped entirely, so a holiday's
// undo snapshot always restores exactly what it recorded. Past sessions,
// outcomes, and every run are never touched.

import type { Session, TimeOffAdjustment, WeekMeta } from '../types'

export interface PlanReconciliation {
  deleteIds: string[]
  add: Session[]
  weeks: WeekMeta[]
  skippedWeeks: number[]
}

function category(s: Session): 'strength' | 'run' {
  return s.type === 'strength' ? 'strength' : 'run'
}

export function isUntouchedPlan(s: Session, today: string, protectedIds: Set<string>): boolean {
  return (
    s.status === 'planned' &&
    !s.linkedRunId &&
    !s.completedAt &&
    !s.originalDate &&
    !s.injuryVariant &&
    !s.guidedProgress &&
    s.date >= today &&
    !protectedIds.has(s.id)
  )
}

export function reconcilePlanWeeks(input: {
  existing: Session[]
  existingWeeks: WeekMeta[]
  generated: Session[]
  generatedWeeks: WeekMeta[]
  weeksToRegenerate: number[]
  adjustments: TimeOffAdjustment[]
  today: string
}): PlanReconciliation {
  const active = input.adjustments.filter((a) => !a.undone)
  const protectedIds = new Set(active.flatMap((a) => [...a.insertedSessionIds, ...a.previousSessions.map((s) => s.id)]))
  const adjustedWeeks = new Set(active.flatMap((a) => a.affectedWeeks))

  const skippedWeeks = input.weeksToRegenerate.filter((w) => adjustedWeeks.has(w))
  const targets = new Set(input.weeksToRegenerate.filter((w) => !adjustedWeeks.has(w)))

  const inTargets = input.existing.filter((s) => targets.has(s.week))
  const replaceable = inTargets.filter((s) => isUntouchedPlan(s, input.today, protectedIds))
  const replaceableIds = new Set(replaceable.map((s) => s.id))
  // A kept session occupies its slot (moved ones their original day) so the
  // generator never double-books that day.
  const occupied = new Set(
    inTargets.filter((s) => !replaceableIds.has(s.id)).map((s) => `${category(s)}|${s.originalDate ?? s.date}`),
  )

  const add = input.generated.filter(
    (g) => targets.has(g.week) && g.date >= input.today && !occupied.has(`${category(g)}|${g.date}`),
  )

  const weeks = input.generatedWeeks
    .filter((w) => targets.has(w.week))
    .filter((w) => {
      const current = input.existingWeeks.find((e) => e.week === w.week)
      // Week metadata is only rewritten for weeks that line up date-wise.
      return !current || current.startDate === w.startDate
    })

  return { deleteIds: [...replaceableIds], add, weeks, skippedWeeks }
}
