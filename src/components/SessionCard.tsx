import { estimateSessionDurationMinutes, formatPace, formatPaceRange } from '../lib/paceZones'
import { todayISO } from '../lib/dates'
import { getDisplayStatus, DISPLAY_STATUS_STYLE } from '../lib/sessionStatus'
import type { CardAccentUnlock } from '../lib/achievements'
import { strengthSessionLabel } from '../lib/strengthBlocks'
import { useSessionDetail } from '../context/SessionDetailContext'
import { racePaceFor, raceTitle } from '../lib/raceWeek'
import RaceFlag from './RaceFlag'
import type { PaceZones, Session, SessionType } from '../types'

const CARD_ACCENT_STYLE: Record<CardAccentUnlock, string> = {
  bronze: 'ring-2 ring-[#b45309]/60',
  silver: 'ring-2 ring-[#94a3b8]/60',
  gold: 'ring-2 ring-[#eab308]/60',
  platinum: 'ring-2 ring-[#a78bfa]/60',
}

export const SESSION_TYPE_LABELS: Record<SessionType, string> = {
  easy: 'Easy run',
  long: 'Long run',
  tempo: 'Tempo',
  'marathon-pace': 'Marathon pace',
  strides: 'Strides',
  race: 'Race day',
  rest: 'Rest',
  strength: 'Strength',
}

export { racePaceFor }

export function paceGuidanceFor(session: Session, zones: PaceZones): string {
  switch (session.type) {
    case 'easy':
    case 'long':
    case 'strides':
      return formatPaceRange(zones.easyPaceMinSecPerKm, zones.easyPaceMaxSecPerKm)
    case 'tempo':
      return formatPaceRange(zones.tempoPaceMinSecPerKm, zones.tempoPaceMaxSecPerKm)
    case 'marathon-pace':
      return formatPace(zones.marathonPaceSecPerKm)
    case 'race':
      return formatPace(racePaceFor(session, zones))
    case 'rest':
    case 'strength':
      return '—'
  }
}

interface SessionCardProps {
  session: Session
  zones: PaceZones
  onLog?: (session: Session) => void
  cardAccent?: CardAccentUnlock
}

export default function SessionCard({ session, zones, onLog, cardAccent }: SessionCardProps) {
  const { openSessionDetail } = useSessionDetail()
  const estimatedMinutes = estimateSessionDurationMinutes(session.plannedDistanceKm, zones)
  const showFuelingReminder = session.type === 'long' && estimatedMinutes > 90
  const canLog =
    session.type !== 'rest' &&
    session.type !== 'strength' &&
    session.status !== 'completed' &&
    session.status !== 'skipped'
  const displayStatus = getDisplayStatus(session, todayISO())
  const statusStyle = DISPLAY_STATUS_STYLE[displayStatus]
  const isRace = session.type === 'race'

  return (
    <div
      onClick={() => openSessionDetail(session)}
      className={`rounded-2xl border p-4 ${isRace ? 'border-danger/50 bg-danger/5' : 'border-border bg-surface'} ${cardAccent ? CARD_ACCENT_STYLE[cardAccent] : ''}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          {isRace ? (
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-danger">
              <RaceFlag className="h-3.5 w-3.5" />
              {raceTitle(session)}
            </p>
          ) : (
            <p className="text-xs uppercase tracking-wide text-ink-faint">{SESSION_TYPE_LABELS[session.type]}</p>
          )}
          <p className="mt-1 text-2xl font-semibold text-ink">
            {session.type === 'rest'
              ? 'Rest day'
              : session.type === 'strength'
                ? strengthSessionLabel(session)
                : `${session.plannedDistanceKm} km`}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-medium ${statusStyle.badge}`}>
          {statusStyle.icon ? `${statusStyle.icon} ` : ''}
          {statusStyle.label}
        </span>
      </div>

      <p className="mt-2 text-sm text-ink-muted">{session.description}</p>

      {session.type !== 'rest' && session.type !== 'strength' && (
        <p className="mt-2 text-sm text-ink-muted">
          Target pace: <span className="text-ink">{paceGuidanceFor(session, zones)}</span>
        </p>
      )}

      {session.type === 'strength' && session.exercises && (
        <ul className="mt-2 list-disc pl-4 text-sm text-ink-muted">
          {session.exercises.slice(0, 3).map((exercise) => (
            <li key={exercise.exerciseId}>{exercise.name}</li>
          ))}
        </ul>
      )}

      {showFuelingReminder && (
        <div className="mt-3 rounded-xl border border-warning/40 bg-warning/10 p-3">
          <p className="text-sm font-medium text-warning">Fueling reminder</p>
          <ul className="mt-1 list-disc pl-4 text-sm text-warning">
            <li>Take a gel every 30-40 min starting around minute 40</li>
            <li>Sip fluids regularly throughout</li>
          </ul>
        </div>
      )}

      {canLog && onLog && (
        <button
          onClick={(e) => {
            e.stopPropagation()
            onLog(session)
          }}
          className="mt-4 w-full rounded-xl bg-accent py-3 text-base font-semibold text-accent-fg"
        >
          {isRace ? 'Log race result' : 'Log this run'}
        </button>
      )}
      {session.status === 'completed' && (
        <p className="mt-4 text-center text-sm font-medium text-accent">Logged</p>
      )}
    </div>
  )
}
