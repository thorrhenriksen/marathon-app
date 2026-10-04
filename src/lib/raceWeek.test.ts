import { describe, it, expect } from 'vitest'
import { applyRaceWeek } from './raceWeek'
import { computeCurrentFitness } from './fitness'
import { computeGoalEngineState, tenKGateTarget, DEFAULT_A_GOAL_SECONDS } from './goalEngine'
import { generatePlan } from '../db/seed'
import { generateStrengthSessions } from './strengthSchedule'
import { addDays, daysBetween } from './dates'
import type { WeekSeed } from '../db/weekPlan'
import type { Goal, Run, Session } from '../types'

const BASE: WeekSeed = {
  week: 13,
  phase: 2,
  targetVolumeKm: 31,
  sessions: [
    { dayOffset: 1, type: 'easy', distanceKm: 6, description: 'Easy run + strides (4-6 x 20s)' },
    { dayOffset: 3, type: 'tempo', distanceKm: 6, description: 'Tempo: 3 x 5 min' },
    { dayOffset: 5, type: 'easy', distanceKm: 6, description: 'Easy run' },
    { dayOffset: 6, type: 'long', distanceKm: 13, description: 'Long run' },
  ],
}

describe('race-week shape', () => {
  it('replaces the Sunday long run, turns quality into easy + strides, rests the day before', () => {
    const shaped = applyRaceWeek(BASE, '2026-11-16', { date: '2026-11-22', distanceKm: 10, name: '10K race' })
    expect(shaped.sessions.map((s) => [s.dayOffset, s.type, s.distanceKm])).toEqual([
      [1, 'easy', 6],
      [3, 'easy', 6],
      [5, 'rest', 2],
      [6, 'race', 10],
    ])
    expect(shaped.sessions[1].description).toMatch(/strides/)
    expect(shaped.sessions[3]).toMatchObject({ raceName: '10K race' })
    expect(shaped.targetVolumeKm).toBe(24)
  })

  it('places a non-Sunday race on its own date and still drops the long run', () => {
    const shaped = applyRaceWeek(BASE, '2026-11-16', { date: '2026-11-21', distanceKm: 5, name: 'Parkrun' })
    expect(shaped.sessions.map((s) => [s.dayOffset, s.type])).toEqual([
      [1, 'easy'],
      [3, 'easy'],
      [4, 'rest'],
      [5, 'race'],
    ])
  })
})

describe('the 15 November 10K in the generated plan', () => {
  const { sessions, weeks } = generatePlan()
  const strength = generateStrengthSessions()
  const week12 = sessions.filter((s) => s.week === 12).sort((a, b) => (a.date < b.date ? -1 : 1))

  it('shapes week 12 as a race week', () => {
    expect(week12.map((s) => [s.date, s.type, s.plannedDistanceKm])).toEqual([
      ['2026-11-10', 'easy', 5],
      ['2026-11-12', 'easy', 5],
      ['2026-11-14', 'rest', 2],
      ['2026-11-15', 'race', 10],
    ])
    expect(week12.at(-1)!.raceName).toBe('10K race')
    expect(weeks.find((w) => w.week === 12)!.targetVolumeKm).toBe(22)
    // Not the marathon's race week (that flag drives the race-week achievement).
    expect(weeks.find((w) => w.week === 12)!.isRaceWeek).toBe(false)
  })

  it('keeps strength out of the 48 h before the race', () => {
    for (const s of strength.filter((x) => x.week === 12)) {
      expect(daysBetween(s.date, '2026-11-15')).toBeGreaterThan(2)
    }
  })
})

describe('race results and fitness', () => {
  const raceSession: Session = {
    id: 'race-10k',
    week: 12,
    date: '2026-11-15',
    type: 'race',
    plannedDistanceKm: 10,
    description: '10K race',
    raceName: '10K race',
    status: 'completed',
    linkedRunId: 'r-race',
  }
  // Steady easy running at 6:00/km, weekly from August (past the 6-week seed window).
  const training: Run[] = Array.from({ length: 16 }, (_, i) => ({
    id: `r${i}`,
    date: addDays('2026-08-01', i * 7),
    distanceKm: 8,
    durationSeconds: 8 * 360,
    paceSecPerKm: 360,
    type: 'easy' as const,
    effort: 4,
  }))
  // Logged against the race session but typed 'easy' (e.g. a Strava import default).
  const raceRun: Run = {
    id: 'r-race',
    date: '2026-11-15',
    distanceKm: 10,
    durationSeconds: 46 * 60,
    paceSecPerKm: 276,
    type: 'easy',
    effort: 9,
    linkedSessionId: 'race-10k',
  }

  it('a run linked to a race session updates fitness directly, bypassing the growth cap', () => {
    const today = '2026-11-16'
    const withoutLink = computeCurrentFitness([...training, raceRun], [], today)!
    const withLink = computeCurrentFitness([...training, raceRun], [], today, new Set(['race-10k']))!
    expect(withLink.source.kind).toBe('race')
    expect(withLink.source.runId).toBe('r-race')
    // As a training run the jump is capped; as a race it lands in full.
    expect(withLink.vdot).toBeGreaterThan(withoutLink.vdot + 1)
    expect(withLink.capped).toBe(false)
  })

  it('surfaces the 10K as an early checkpoint (CP) with on-track and predicted targets', () => {
    const goal: Goal = { id: 'goal', targetTimeSeconds: DEFAULT_A_GOAL_SECONDS, aGoalSeconds: DEFAULT_A_GOAL_SECONDS, updatedAt: '' }
    const plan = generatePlan()
    const planRace = plan.sessions.find((s) => s.date === '2026-11-15' && s.type === 'race')!
    const before = computeGoalEngineState({ goal, runs: training.slice(0, 13), sessions: plan.sessions, weeks: plan.weeks, today: '2026-10-30' })
    expect(before.checkpoints).toHaveLength(1)
    const cp = before.checkpoints[0]
    expect(cp).toMatchObject({ name: '10K race', date: '2026-11-15', status: 'upcoming', sessionId: planRace.id })
    // 3:25 marathon ≈ 44:25 10K; same target as Gate 1.
    expect(cp.onTrackSeconds).toBe(tenKGateTarget(DEFAULT_A_GOAL_SECONDS))
    expect(Math.abs(cp.onTrackSeconds - (44 * 60 + 25))).toBeLessThanOrEqual(15)
    expect(cp.predictedSeconds).toBeGreaterThan(cp.onTrackSeconds)
    // The half (inside Gate 2's window) and the marathon are not checkpoints.
    expect(before.checkpoints.every((c) => c.distanceKm < 21)).toBe(true)
    // Gates are unchanged by the checkpoint.
    expect(before.gateStatus.gates.map((g) => g.id)).toEqual(['gate-10k', 'gate-half'])

    const sessions = plan.sessions.map((s) => (s.id === planRace.id ? { ...raceSession, id: planRace.id } : s))
    const after = computeGoalEngineState({
      goal,
      runs: [...training, { ...raceRun, linkedSessionId: planRace.id }],
      sessions,
      weeks: plan.weeks,
      today: '2026-11-16',
    })
    expect(after.checkpoints[0].status).toBe('below')
    expect(after.checkpoints[0].result?.durationSeconds).toBe(46 * 60)
    expect(after.fitness?.source.kind).toBe('race')
  })
})
