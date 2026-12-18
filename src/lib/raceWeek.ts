// Races other than the marathon itself (tune-ups, checkpoints) and the
// race-week shape they impose on the static plan week that contains them:
//   • the race replaces the long run, on its actual date;
//   • tempo / marathon-pace sessions become easy + strides;
//   • the day before is rest, or an optional 2 km shakeout;
//   • runs 2-3 days before are short (≤ 5 km) and easy, no strides;
//   • the week's target volume is recomputed from what's left.
// Strength placement (nothing within 48 h before a race) is handled by the
// strength scheduler, which sees the race in the week's runs.

import { addDays, daysBetween } from './dates'
import { equivalentTimeSeconds } from './vdot'
import type { PaceZones, Session } from '../types'
import type { SessionSeed, WeekSeed } from '../db/weekPlan'

export interface PlannedRace {
  /** ISO date, YYYY-MM-DD */
  date: string
  distanceKm: number
  name: string
}

const QUALITY_TYPES = new Set(['tempo', 'marathon-pace'])
/** Runs this many days before a race are capped at TAPER_MAX_KM, easy. */
const TAPER_DAYS = 3
const TAPER_MAX_KM = 5

export function raceInWeek(races: PlannedRace[], weekStart: string): PlannedRace | undefined {
  const weekEnd = addDays(weekStart, 6)
  return races.find((r) => r.date >= weekStart && r.date <= weekEnd)
}

export function applyRaceWeek(seed: WeekSeed, weekStart: string, race: PlannedRace): WeekSeed {
  const raceOffset = daysBetween(weekStart, race.date)
  const dayBefore = raceOffset - 1

  const kept: SessionSeed[] = seed.sessions
    .filter((s) => s.type !== 'long' && s.dayOffset !== raceOffset && s.dayOffset !== dayBefore)
    .map((s): SessionSeed => {
      if (s.dayOffset >= raceOffset - TAPER_DAYS && s.dayOffset < raceOffset && s.distanceKm > TAPER_MAX_KM) {
        return { ...s, type: 'easy', distanceKm: TAPER_MAX_KM, description: 'Short easy run, pre-race taper' }
      }
      return QUALITY_TYPES.has(s.type)
        ? { ...s, type: 'easy', description: 'Easy run + strides (4-6 x 20s), race week' }
        : s
    })
  if (dayBefore >= 0) {
    kept.push({ dayOffset: dayBefore, type: 'rest', distanceKm: 2, description: 'Rest day, or optional easy 2 km shakeout jog' })
  }
  kept.push({ dayOffset: raceOffset, type: 'race', distanceKm: race.distanceKm, description: race.name, raceName: race.name })

  const sessions = kept.sort((a, b) => a.dayOffset - b.dayOffset)
  const targetVolumeKm = Math.round(sessions.reduce((sum, s) => sum + s.distanceKm, 0) * 10) / 10
  return { ...seed, targetVolumeKm, sessions }
}

/** Display name for a race session: its name, else the description. */
export function raceTitle(session: Pick<Session, 'raceName' | 'description'>): string {
  return session.raceName ?? session.description
}

/** The marathon itself (race day) vs a shorter race on the way there. */
export function isMarathonRace(session: Pick<Session, 'type' | 'plannedDistanceKm'>): boolean {
  return session.type === 'race' && session.plannedDistanceKm > 30
}

/** Marathon race day follows the race-day plan (B goal until the gates
 *  unlock A); a shorter race follows current fitness's equivalent. */
export function racePaceFor(session: Session, zones: PaceZones): number {
  if (isMarathonRace(session)) return zones.raceDayPaceSecPerKm
  if (zones.currentVdot === undefined) return zones.halfMarathonPaceSecPerKm
  return equivalentTimeSeconds(zones.currentVdot, session.plannedDistanceKm * 1000) / session.plannedDistanceKm
}
