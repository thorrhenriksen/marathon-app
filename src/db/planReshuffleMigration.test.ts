import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Session, Settings, TimeOffAdjustment, WeekMeta } from '../types'

// Minimal in-memory stand-in for the Dexie tables the migration touches.
const store = vi.hoisted(() => ({
  settings: new Map<string, Settings>(),
  sessions: new Map<string, Session>(),
  weeks: new Map<number, WeekMeta>(),
  timeOffAdjustments: new Map<string, TimeOffAdjustment>(),
}))

vi.mock('./db', () => {
  const table = <K, V extends object>(map: Map<K, V>, key: (v: V) => K) => ({
    get: async (k: K) => map.get(k),
    toArray: async () => [...map.values()],
    update: async (k: K, changes: Partial<V>) => {
      const v = map.get(k)
      if (v) map.set(k, { ...v, ...changes })
    },
    bulkDelete: async (ks: K[]) => ks.forEach((k) => map.delete(k)),
    bulkAdd: async (vs: V[]) =>
      vs.forEach((v) => {
        if (map.has(key(v))) throw new Error('ConstraintError')
        map.set(key(v), v)
      }),
    bulkPut: async (vs: V[]) => vs.forEach((v) => map.set(key(v), v)),
  })
  return {
    db: {
      transaction: async (...args: unknown[]) => (args[args.length - 1] as () => Promise<void>)(),
      settings: table(store.settings, (s) => s.id),
      sessions: table(store.sessions, (s) => s.id),
      weeks: table(store.weeks, (w) => w.week),
      timeOffAdjustments: table(store.timeOffAdjustments, (a) => a.id),
    },
  }
})

import { runPlanReshuffleMigration } from './planReshuffleMigration'
import { generatePlan } from './seed'
import { RUN_PLAN_VERSION } from './weekPlan'

const TODAY = '2026-10-04'

function week(n: number, startDate: string, over: Partial<WeekMeta> = {}): WeekMeta {
  return {
    week: n,
    startDate,
    phase: 1,
    phaseLabel: 'Base building',
    targetVolumeKm: 20,
    isCutback: false,
    isHolidayMaintenance: false,
    isHalfMarathonWeek: false,
    isRaceWeek: false,
    isTaper: false,
    ...over,
  }
}

function session(id: string, w: number, date: string, over: Partial<Session> = {}): Session {
  return { id, week: w, date, type: 'easy', plannedDistanceKm: 5, description: 'Easy run', status: 'planned', ...over }
}

// Snapshot of an existing install on the original plan: week 6 is history,
// week 7 is the old cutback (long 7), week 8 the old phase-2 start.
function seedLegacyInstall() {
  store.settings.clear()
  store.sessions.clear()
  store.weeks.clear()
  store.timeOffAdjustments.clear()
  store.settings.set('settings', {
    id: 'settings',
    preferredDays: [2, 4, 6, 0],
    units: 'km',
    hasRequestedPersistence: true,
    theme: 'dark',
    strengthPlanVersion: 2,
  })
  ;[
    week(6, '2026-09-28', { targetVolumeKm: 24 }),
    week(7, '2026-10-05', { targetVolumeKm: 18, isCutback: true }),
    week(8, '2026-10-12', { phase: 2, phaseLabel: 'Aerobic development', targetVolumeKm: 26 }),
    week(18, '2026-12-21', { phase: 2, phaseLabel: 'Aerobic development', isHolidayMaintenance: true }),
  ].forEach((w) => store.weeks.set(w.week, w))
  ;[
    session('w6-tue', 6, '2026-09-29', { status: 'completed', linkedRunId: 'r1' }),
    session('w6-thu', 6, '2026-10-01', { status: 'missed' }),
    session('w6-sun', 6, '2026-10-04', { type: 'long', plannedDistanceKm: 10, description: 'Long run' }),
    session('w7-tue', 7, '2026-10-06', { plannedDistanceKm: 5, description: 'Easy run (cutback week)' }),
    session('w7-thu', 7, '2026-10-08', { status: 'handled', plannedDistanceKm: 6 }),
    session('w7-sun', 7, '2026-10-11', { type: 'long', plannedDistanceKm: 7, description: 'Long run (cutback week)' }),
    session('w8-sun', 8, '2026-10-18', { type: 'long', plannedDistanceKm: 10 }),
    session('w8-strength', 8, '2026-10-12', { type: 'strength', plannedDistanceKm: 0, variant: 'A', strengthBlock: 1 }),
    session('w18-tue', 18, '2026-12-22', { plannedDistanceKm: 5 }),
  ].forEach((s) => store.sessions.set(s.id, s))
}

const byWeek = (w: number) => [...store.sessions.values()].filter((s) => s.week === w)
const runOn = (date: string) => [...store.sessions.values()].find((s) => s.date === date && s.type !== 'strength')

describe('plan reshuffle migration (calf-injury slide)', () => {
  beforeEach(seedLegacyInstall)

  it('leaves past weeks and every session with an outcome untouched', async () => {
    const before = byWeek(6).map((s) => ({ ...s }))
    const handled = { ...store.sessions.get('w7-thu')! }
    await runPlanReshuffleMigration(TODAY)
    expect(byWeek(6)).toEqual(before)
    expect(store.weeks.get(6)!.targetVolumeKm).toBe(24)
    expect(store.sessions.get('w7-thu')).toEqual(handled)
    // Weeks outside the reshuffle range (the holiday) are untouched.
    expect(store.sessions.get('w18-tue')!.plannedDistanceKm).toBe(5)
    expect(store.weeks.get(18)!.isHolidayMaintenance).toBe(true)
  })

  it('reshapes weeks 7–9 as requested', async () => {
    await runPlanReshuffleMigration(TODAY)
    // Week 7: base shape, long run 10 km, the handled Thursday is not double-booked.
    expect(runOn('2026-10-11')).toMatchObject({ type: 'long', plannedDistanceKm: 10 })
    expect(byWeek(7).filter((s) => s.date === '2026-10-08' && s.type !== 'strength')).toHaveLength(1)
    expect(store.weeks.get(7)).toMatchObject({ phase: 1, isCutback: false })
    // Week 8: cutback, long 7, base phase still.
    expect(runOn('2026-10-18')).toMatchObject({ type: 'long', plannedDistanceKm: 7 })
    expect(store.weeks.get(8)).toMatchObject({ phase: 1, isCutback: true, targetVolumeKm: 18 })
    // Cutback strength takes a set off (block 1 A squat is 3 sets normally).
    const w8a = byWeek(8).find((s) => s.type === 'strength' && s.variant === 'A')!
    expect(w8a.exercises![0].sets).toBe(2)
    expect(store.sessions.has('w8-strength')).toBe(false)
    // Week 9: aerobic development, 4 runs (Tue/Thu/Sat/Sun), long 10.
    const w9runs = byWeek(9).filter((s) => s.type !== 'strength').map((s) => s.date).sort()
    expect(w9runs).toEqual(['2026-10-20', '2026-10-22', '2026-10-24', '2026-10-25'])
    expect(runOn('2026-10-25')).toMatchObject({ type: 'long', plannedDistanceKm: 10 })
    expect(store.weeks.get(9)).toMatchObject({ phase: 2, phaseLabel: 'Aerobic development' })
  })

  it('is idempotent: a second run changes nothing', async () => {
    await runPlanReshuffleMigration(TODAY)
    expect(store.settings.get('settings')!.runPlanVersion).toBe(RUN_PLAN_VERSION)
    const snapshot = JSON.stringify([...store.sessions.values()])
    const weeksSnapshot = JSON.stringify([...store.weeks.values()])
    await runPlanReshuffleMigration(TODAY)
    await runPlanReshuffleMigration('2026-10-20')
    expect(JSON.stringify([...store.sessions.values()])).toBe(snapshot)
    expect(JSON.stringify([...store.weeks.values()])).toBe(weeksSnapshot)
  })

  it('skips a week covered by an active time-off adjustment', async () => {
    store.timeOffAdjustments.set('adj', {
      id: 'adj',
      timeOffId: 't',
      createdAt: '2026-10-01T00:00:00Z',
      summary: [],
      affectedWeeks: [7],
      previousSessions: [],
      insertedSessionIds: [],
      undone: false,
    })
    const week7 = JSON.stringify(byWeek(7))
    await runPlanReshuffleMigration(TODAY)
    expect(JSON.stringify(byWeek(7))).toBe(week7)
    expect(runOn('2026-10-18')).toMatchObject({ plannedDistanceKm: 7 })
  })

  it('upgrades a v2 install to the race-shaped week 12, once', async () => {
    store.settings.set('settings', { ...store.settings.get('settings')!, runPlanVersion: 2 })
    store.weeks.set(12, week(12, '2026-11-09', { phase: 2, isCutback: true, targetVolumeKm: 24 }))
    store.sessions.set('w12-sun', session('w12-sun', 12, '2026-11-15', { type: 'long', plannedDistanceKm: 9 }))
    store.sessions.set('w12-sat', session('w12-sat', 12, '2026-11-14', { plannedDistanceKm: 5 }))
    await runPlanReshuffleMigration(TODAY)
    expect(store.sessions.has('w12-sun')).toBe(false)
    expect(runOn('2026-11-15')).toMatchObject({ type: 'race', plannedDistanceKm: 10, raceName: '10K race' })
    expect(runOn('2026-11-14')).toMatchObject({ type: 'rest', plannedDistanceKm: 2 })
    expect(store.weeks.get(12)!.targetVolumeKm).toBe(22)
    // v2 weeks outside the v3 step are not regenerated again.
    expect(store.sessions.get('w7-tue')!.plannedDistanceKm).toBe(5)
    const snapshot = JSON.stringify([...store.sessions.values()])
    await runPlanReshuffleMigration(TODAY)
    expect(JSON.stringify([...store.sessions.values()])).toBe(snapshot)
  })

  it('upgrades a v3 install to the 14 Feb gate race and post-race recovery', async () => {
    store.settings.set('settings', { ...store.settings.get('settings')!, runPlanVersion: 3 })
    store.weeks.set(25, week(25, '2027-02-08', { phase: 3, targetVolumeKm: 47 }))
    store.sessions.set('w25-thu', session('w25-thu', 25, '2027-02-11', { type: 'marathon-pace', plannedDistanceKm: 8 }))
    store.sessions.set('w25-sun', session('w25-sun', 25, '2027-02-14', { type: 'long', plannedDistanceKm: 24 }))
    store.sessions.set('w26-tue', session('w26-tue', 26, '2027-02-16', { plannedDistanceKm: 6 }))
    await runPlanReshuffleMigration(TODAY)
    expect(store.sessions.has('w25-sun')).toBe(false)
    expect(runOn('2027-02-14')).toMatchObject({ type: 'race', plannedDistanceKm: 10, raceName: '10K race (Gate 1)' })
    expect(runOn('2027-02-11')).toMatchObject({ type: 'easy', plannedDistanceKm: 5 })
    expect(runOn('2027-02-13')).toMatchObject({ type: 'rest', plannedDistanceKm: 2 })
    expect(runOn('2027-02-16')).toMatchObject({ type: 'easy', plannedDistanceKm: 5 })
    expect(store.weeks.get(25)!.targetVolumeKm).toBe(25)
  })

  it('does nothing on a fresh install already on the latest plan', async () => {
    store.settings.set('settings', { ...store.settings.get('settings')!, runPlanVersion: RUN_PLAN_VERSION })
    const snapshot = JSON.stringify([...store.sessions.values()])
    await runPlanReshuffleMigration(TODAY)
    expect(JSON.stringify([...store.sessions.values()])).toBe(snapshot)
  })
})

describe('regenerated plan shape', () => {
  const { sessions, weeks } = generatePlan()
  const longKm = (w: number) => sessions.find((s) => s.week === w && s.type === 'long')?.plannedDistanceKm ?? 0

  it('keeps 35 weeks to race day with phases 8 / 11 / 13 / 3', () => {
    const count = (p: number) => weeks.filter((w) => w.phase === p).length
    expect(weeks).toHaveLength(35)
    expect([count(1), count(2), count(3), count(4)]).toEqual([8, 11, 13, 3])
    expect(sessions.find((s) => s.week === 35 && s.type === 'race')!.date).toBe('2027-04-25')
  })

  it('peaks at 32 km and keeps the half marathon 6–8 weeks out', () => {
    expect(Math.max(...weeks.map((w) => longKm(w.week)))).toBe(32)
    const half = sessions.find((s) => s.type === 'race' && s.plannedDistanceKm === 21.1)!
    const weeksOut = (Date.parse('2027-04-25') - Date.parse(half.date)) / (7 * 86400000)
    expect(weeksOut).toBeGreaterThanOrEqual(6)
    expect(weeksOut).toBeLessThanOrEqual(8)
  })

  it('never jumps weekly volume more than ~12% over the previous non-cutback build week (weeks 7–17)', () => {
    for (let w = 8; w <= 17; w++) {
      const meta = weeks.find((x) => x.week === w)!
      if (meta.isCutback) continue
      let ref = w - 1
      while (weeks.find((x) => x.week === ref)!.isCutback) ref--
      const prev = weeks.find((x) => x.week === ref)!.targetVolumeKm
      expect(meta.targetVolumeKm / prev).toBeLessThanOrEqual(1.12)
    }
  })

  it('week target volumes match the sum of their runs', () => {
    for (const w of weeks) {
      const sum = sessions.filter((s) => s.week === w.week).reduce((t, s) => t + s.plannedDistanceKm, 0)
      expect(Math.round(sum * 10) / 10).toBe(w.targetVolumeKm)
    }
  })
})
