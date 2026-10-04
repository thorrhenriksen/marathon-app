// Core domain types for the marathon training app.
// All data is persisted locally via Dexie (IndexedDB) — see src/db/db.ts.

export type SessionType =
  | 'easy'
  | 'long'
  | 'tempo'
  | 'marathon-pace'
  | 'strides'
  | 'race'
  | 'rest'
  | 'strength'

export type SessionStatus =
  | 'planned'
  | 'completed'
  | 'skipped'
  | 'moved'
  | 'handled' // set by the "Not feeling 100%" quick-adjust action
  | 'downgraded-to-mobility' // strength session reduced to the 5-min mobility block only
  | 'missed' // explicitly marked as not done (distinct from an unresolved past session)

export type StrengthVariant = 'A' | 'B'

export type StrengthEquipment = 'bodyweight' | 'dumbbell' | 'pullup-bar' | 'mat' | 'chair'

export interface StrengthExerciseCatalogEntry {
  id: string
  name: string
  targetArea: string
  equipment: StrengthEquipment
  formCue: string
  /** 2-3 short form cues shown in the exercise detail sheet. */
  cues: string[]
  commonMistake: string
  easierVariation?: string
  harderVariation?: string
}

/** Per-session snapshot — denormalized from the catalog so historical
 *  sessions keep the exact prescription shown even if the catalog changes. */
export interface SessionExercise {
  exerciseId: string
  name: string
  sets: number
  /** Exactly one of reps / holdSeconds is set. */
  reps?: number
  holdSeconds?: number
  formCue: string
  completed: boolean
  /** Human-readable prescription (e.g. "3 × 8–12", "3 × 8/side · 3-1-1
   *  tempo"). When present it's shown instead of sets × reps/hold. */
  prescription?: string
  /** Movement slot, used by injury-variant substitution. */
  slot?: StrengthSlot
  /** Plyometric work — dropped when a knee/toe variant was used recently. */
  isPlyo?: boolean
}

export type StrengthSlot =
  | 'squat'
  | 'hinge'
  | 'step'
  | 'hamstring'
  | 'calf'
  | 'push'
  | 'pull'
  | 'core'
  | 'adductor'
  | 'abductor'
  | 'plyo'
  | 'activation'

export interface Session {
  id: string
  week: number
  /** ISO date, YYYY-MM-DD */
  date: string
  type: SessionType
  plannedDistanceKm: number
  description: string
  status: SessionStatus
  /** Set when a session is moved to a different day within its week. */
  originalDate?: string
  /** Set once a Run has been logged against this session. */
  linkedRunId?: string
  /** Race sessions only: the race's name (e.g. "10K race"). A run logged
   *  against a race session is a race result (uncapped fitness evidence). */
  raceName?: string
  /** ISO datetime — set alongside status: 'completed' for strength sessions. */
  completedAt?: string
  /** Strength sessions only, below. */
  variant?: StrengthVariant
  exercises?: SessionExercise[]
  estimatedMinutes?: number
  completionNote?: string
  /** Periodization block (1–6) a strength session was generated from. */
  strengthBlock?: number
  /** Injury-variant substitution applied to a strength session (tracked for
   *  the goal-engine gate and the "smart call" achievement). */
  injuryVariant?: InjuryVariant
  /** Resume point for guided mode — persisted so an app kill mid-workout can resume. */
  guidedProgress?: GuidedProgress
}

export type SessionFormat = 'straight' | 'circuit'

/** Guided-mode resume point. The format/step/round/completedSets fields are
 *  absent on progress saved before circuit mode existed (straight sets). */
export interface GuidedProgress {
  currentExerciseIndex: number
  completedExerciseIds: string[]
  format?: SessionFormat
  /** Number of guided steps completed (a step is one set in circuit mode,
   *  one whole exercise in straight sets). */
  stepIndex?: number
  /** Circuit round of the next step (0 for the primer / straight sets). */
  round?: number
  /** Sets completed per exercise id. */
  completedSets?: Record<string, number>
}

export type InjuryVariant = 'sore-knees' | 'sore-toe' | 'sore-knees-toe'

export type TimeOffLabel = 'holiday' | 'illness' | 'other'

export interface TimeOff {
  id: string
  /** ISO date, YYYY-MM-DD, inclusive */
  startDate: string
  /** ISO date, YYYY-MM-DD, inclusive */
  endDate: string
  label: TimeOffLabel
  note?: string
}

export interface Run {
  id: string
  /** ISO date, YYYY-MM-DD */
  date: string
  distanceKm: number
  durationSeconds: number
  /** Derived: durationSeconds / distanceKm */
  paceSecPerKm: number
  type: SessionType | 'other'
  /** Perceived effort, 1-10 */
  effort: number
  note?: string
  linkedSessionId?: string
  /** ISO datetime the run was logged at. Absent for older/legacy entries. */
  loggedAt?: string
  /** Set when the run was imported from (or linked to) a Strava activity. */
  stravaActivityId?: number
}

/** A Strava run activity as cached on-device, reduced to what the import
 *  card and add-run prefill need. */
export interface StravaActivity {
  id: number
  name: string
  /** Strava's start_date_local, e.g. "2026-10-01T07:12:00Z" (local wall time despite the Z). */
  startDateLocal: string
  distanceMeters: number
  movingTimeSeconds: number
}

export interface StravaConnection {
  accessToken: string
  refreshToken: string
  /** Epoch seconds. */
  expiresAt: number
  athleteName: string
  athleteId?: number
  /** Set when Strava rejected the refresh token — the user must reconnect. */
  needsReconnect?: boolean
}

/** Single-row Strava state (id 'strava'). Device-local only; included in backups. */
export interface StravaState {
  id: 'strava'
  connection?: StravaConnection
  /** Activity ids already imported as (or linked to) a run. */
  importedActivityIds: number[]
  /** Activity ids dismissed from the import card — never shown again. */
  ignoredActivityIds: number[]
  /** Last successfully fetched window of recent runs (last 14 days). */
  recentActivities: StravaActivity[]
  /** ISO datetime of the last fetch attempt, for the 30-minute throttle. */
  lastFetchAttemptAt?: string
  /** CSRF state for an in-flight OAuth redirect. */
  pendingOAuthState?: string
}

export interface Goal {
  id: 'goal'
  /** Legacy single goal time. Kept (never rewritten) for backward
   *  compatibility with older backups; the goal engine reads aGoalSeconds. */
  targetTimeSeconds: number
  updatedAt: string
  /** A goal: the aspiration. Only affects race-day pacing, goal references,
   *  and gate targets — never training paces. */
  aGoalSeconds?: number
  /** B goal. Undefined = auto (follows current fitness's marathon equivalent). */
  bGoalSeconds?: number
  /** Races and time trials entered directly (uncapped fitness evidence). */
  fitnessTests?: FitnessTest[]
  /** The A goal (seconds) for which the 3–5 VDOT gap warning was acknowledged. */
  gapAcknowledgedForSeconds?: number
  /** Set when the A-goal unlock celebration has been shown for aGoalSeconds. */
  aGoalUnlockCelebratedForSeconds?: number
}

export interface FitnessTest {
  id: string
  date: string
  distanceKm: number
  durationSeconds: number
  kind: 'race' | 'time-trial'
  note?: string
}

export interface Settings {
  id: 'settings'
  /** 0 = Sunday .. 6 = Saturday, matches JS Date#getDay() */
  preferredDays: number[]
  units: 'km'
  hasRequestedPersistence: boolean
  theme: 'light' | 'dark' | 'system' | 'dawn' | 'midnight'
  /** Ids of achievements whose unlock celebration has already been shown. */
  shownAchievementIds?: string[]
  /** Selected card accent for the Today session card, once unlocked. */
  cardAccent?: 'bronze' | 'silver' | 'gold' | 'platinum'
  /** Persisted expand/collapse state of the Progress tab's Achievements section. */
  achievementsExpanded?: boolean
  /** True when an achievement unlocked while the section was collapsed and hasn't been seen yet. */
  achievementsHasUnseenUnlock?: boolean
  /** Persisted last-selected segment of the Train tab. */
  trainViewTab?: 'week' | 'log'
  /** Persisted last-selected segment of the Progress tab. */
  progressTab?: 'statistics' | 'achievements'
  /** Guided strength session rest-timer duration, in seconds. Defaults to 45. */
  restTimerSeconds?: number
  /** Rest between exercises within a circuit round, in seconds. Defaults to 20. */
  circuitRestSeconds?: number
  /** Default guided strength session format. Defaults to 'straight'. */
  strengthSessionFormat?: SessionFormat
  /** Whether guided mode plays an audio cue at the end of the rest timer. Defaults to true. */
  audioCueEnabled?: boolean
  /** Whether guided mode attempts to keep the screen awake. Defaults to true. */
  wakeLockEnabled?: boolean
  /** Coin-economy event log: one entry per collected achievement. The coin
   *  balance is derived from these plus shopPurchases — never stored. */
  achievementCollections?: AchievementCollection[]
  /** Coin-economy event log: one entry per shop purchase (price 0 for
   *  grandfathered items that were already unlocked before the shop existed). */
  shopPurchases?: ShopPurchase[]
  /** Set once the coin economy has grandfathered prior unlocks and credited
   *  previously-earned achievements. Guards the one-time initialization. */
  coinEconomyInitializedAt?: string
  /** Version of the strength plan generator the stored sessions follow;
   *  2 = six-block periodization from week 6. */
  strengthPlanVersion?: number
  /** Revision of the static running plan the stored future weeks follow
   *  (see PLAN_VERSION_STEPS). Absent = 1, the original 35-week plan. */
  runPlanVersion?: number
  /** Set once the one-off week-6 "sore knees + toe" conversion has run. */
  week6InjuryVariantAppliedAt?: string
  /** Selected celebration animation (a shop cosmetic). Defaults to 'classic'. */
  celebrationStyle?: CelebrationStyle
  /** Selected calendar session-marker style (a shop cosmetic). Defaults to 'dots'. */
  iconPack?: IconPack
}

export type CelebrationStyle = 'classic' | 'fireworks' | 'pulse'
export type IconPack = 'dots' | 'glyphs' | 'squares'

export interface AchievementCollection {
  achievementId: string
  collectedAt: string
  /** Coin value credited at collection time, so later price tweaks never
   *  rewrite a past balance. */
  coins: number
  /** True for achievements earned before the collection flow existed and
   *  credited automatically at initialization. */
  retroactive?: boolean
}

export interface ShopPurchase {
  itemId: string
  purchasedAt: string
  price: number
  grandfathered?: boolean
}

export type Phase = 1 | 2 | 3 | 4

export interface WeekMeta {
  week: number
  /** ISO date, YYYY-MM-DD — Monday of this training week */
  startDate: string
  phase: Phase
  phaseLabel: string
  targetVolumeKm: number
  isCutback: boolean
  isHolidayMaintenance: boolean
  isHalfMarathonWeek: boolean
  isRaceWeek: boolean
  isTaper: boolean
}

export interface TimeOffAdjustment {
  id: string
  timeOffId: string
  createdAt: string
  summary: string[]
  affectedWeeks: number[]
  previousSessions: Session[]
  insertedSessionIds: string[]
  returnWeekNumber?: number
  reEntryTemplateWeek?: number
  undone: boolean
}

export interface PaceZones {
  marathonPaceSecPerKm: number
  easyPaceMinSecPerKm: number
  easyPaceMaxSecPerKm: number
  tempoPaceMinSecPerKm: number
  tempoPaceMaxSecPerKm: number
  raceGoalTimeSeconds: number
  /** Marathon race-day pace: B goal until the gates unlock the A goal. */
  raceDayPaceSecPerKm: number
  /** Current-fitness half-marathon equivalent pace (tune-up race guidance). */
  halfMarathonPaceSecPerKm: number
  /** Current fitness, for race-pace guidance at any shorter race distance. */
  currentVdot?: number
}
