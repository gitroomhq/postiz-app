/**
 * Queue-mode slot assignment for Postiz — Buffer-style queueing.
 *
 * When a post is created in queue mode (no explicit date), Postiz
 * assigns the publish date itself: the next slot on the channel's
 * grid that respects a hard minimum gap from the channel's other
 * scheduled posts, the channel's daily cap when one is configured,
 * and — for a multi-channel set — a stagger across the legs, so
 * queued posts spread across the day instead of bursting.
 *
 * This module is pure: it knows nothing about the database or
 * Nest. The identical algorithm is pinned as a contract by the
 * Spokbot crew's own tooling (utils/postizQueueGuardrail.js,
 * US-FW-065 / US-145), so an external caller and a patched Postiz
 * can never drift apart on what "the next slot" means.
 *
 * Configuration is per channel (Integration.queueSettings, JSON):
 *   grid:           HH:MM wall-clock times in the channel timezone
 *   gapMinutes:     hard minimum gap between two posts of a channel
 *   dailyCap:       max posts per channel per day, or null for none
 *                   (no fixed cap by default — the grid and the gap
 *                   bound the day)
 *   staggerMinutes: offset per leg position within one set
 *   timezone:       IANA timezone the grid is expressed in
 */

export interface QueueConfig {
  grid: string[];
  gapMinutes: number;
  dailyCap: number | null;
  staggerMinutes: number;
  timezone: string;
}

export const DEFAULT_QUEUE_CONFIG: QueueConfig = {
  grid: ['07:15', '10:15', '13:15', '16:45', '20:15'],
  gapMinutes: 120,
  dailyCap: null,
  staggerMinutes: 20,
  timezone: 'UTC',
};

const GRID_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_DAYS = 15;

export function parseQueueConfig(raw?: string | null): QueueConfig {
  if (!raw) {
    return { ...DEFAULT_QUEUE_CONFIG };
  }
  try {
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_QUEUE_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_QUEUE_CONFIG };
  }
}

export function validateQueueConfig(config: QueueConfig): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (
    !Array.isArray(config?.grid) ||
    config.grid.length === 0 ||
    !config.grid.every((t) => typeof t === 'string' && GRID_TIME.test(t))
  ) {
    errors.push('grid: must be a non-empty array of HH:MM times');
  }
  if (!(typeof config?.gapMinutes === 'number' && config.gapMinutes > 0)) {
    errors.push('gapMinutes: must be a positive number of minutes');
  }
  if (
    !(
      config?.dailyCap === null ||
      config?.dailyCap === undefined ||
      (Number.isInteger(config?.dailyCap) && (config?.dailyCap as number) > 0)
    )
  ) {
    errors.push('dailyCap: must be null (no cap) or a positive integer');
  }
  if (
    !(typeof config?.staggerMinutes === 'number' && config.staggerMinutes >= 0)
  ) {
    errors.push('staggerMinutes: must be a non-negative number of minutes');
  }
  return { ok: errors.length === 0, errors };
}

// --- IANA timezone helpers (Intl only, no dependencies) ---

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function zonedParts(instant: Date, timezone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

/** The instant whose wall-clock reading in `timezone` is the given parts. */
function instantForZoned(parts: ZonedParts, timezone: string): Date {
  const guess = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute
  );
  let instant = guess;
  // resolve the zone offset at the guess, then re-resolve once at the
  // corrected instant so DST transitions land on the right side
  for (let i = 0; i < 2; i++) {
    const read = zonedParts(new Date(instant), timezone);
    const readAsUtc = Date.UTC(
      read.year,
      read.month - 1,
      read.day,
      read.hour,
      read.minute
    );
    instant += guess - readAsUtc;
  }
  return new Date(instant);
}

function sameZonedDay(a: Date, b: Date, timezone: string): boolean {
  const pa = zonedParts(a, timezone);
  const pb = zonedParts(b, timezone);
  return pa.year === pb.year && pa.month === pb.month && pa.day === pb.day;
}

// --- the assignment ---

/**
 * The next queue slot for ONE channel.
 *   existing: instants of the channel's already-scheduled posts
 *   after: earliest acceptable instant
 *   staggerOffsetMinutes: this leg's set offset (position x stagger)
 * Returns an instant on the grid (+ offset). Throws when the
 * configuration is invalid or nothing is free within 15 days —
 * a queued post is never squeezed in off-grid.
 */
export function nextQueueSlot(args: {
  config: QueueConfig;
  existing: Date[];
  after: Date;
  staggerOffsetMinutes?: number;
}): Date {
  const config = args.config;
  const v = validateQueueConfig(config);
  if (!v.ok) {
    throw new Error(`invalid queue configuration: ${v.errors.join('; ')}`);
  }
  const offset = args.staggerOffsetMinutes ?? 0;
  const taken = [...(args.existing ?? [])];
  const gapMs = config.gapMinutes * 60 * 1000;
  const start = zonedParts(args.after, config.timezone);

  for (let d = 0; d < MAX_DAYS; d++) {
    const dayProbe = instantForZoned(
      { ...start, hour: 12, minute: 0 },
      config.timezone
    );
    const dayDate = new Date(
      dayProbe.getTime() + d * 24 * 60 * 60 * 1000
    );
    const dayParts = zonedParts(dayDate, config.timezone);
    for (const t of config.grid) {
      const [hh, mm] = t.split(':').map(Number);
      const totalMinutes = hh * 60 + mm + offset;
      const candidate = instantForZoned(
        {
          year: dayParts.year,
          month: dayParts.month,
          day: dayParts.day,
          hour: Math.floor(totalMinutes / 60) % 24,
          minute: totalMinutes % 60,
        },
        config.timezone
      );
      if (candidate < args.after) {
        continue;
      }
      if (
        config.dailyCap !== null &&
        config.dailyCap !== undefined &&
        taken.filter((e) => sameZonedDay(e, candidate, config.timezone))
          .length >= config.dailyCap
      ) {
        continue;
      }
      if (
        taken.some(
          (e) => Math.abs(candidate.getTime() - e.getTime()) < gapMs
        )
      ) {
        continue;
      }
      return candidate;
    }
  }
  throw new Error(`no free queue slot in the next ${MAX_DAYS} days`);
}

/**
 * One slot per channel of a set, in order. Legs already assigned in
 * this call count as existing posts for their channel, so two legs
 * on the same channel still respect the gap from each other. A
 * channel entry is one assignment however many messages its post
 * carries — a chain consumes exactly one slot.
 */
export function assignQueueSet(args: {
  config: QueueConfig;
  channels: { id: string; existing: Date[] }[];
  after: Date;
}): { id: string; date: Date }[] {
  const pools = new Map<string, Date[]>();
  const legs: { id: string; date: Date }[] = [];
  args.channels.forEach((channel, position) => {
    if (!pools.has(channel.id)) {
      pools.set(channel.id, [...(channel.existing ?? [])]);
    }
    const pool = pools.get(channel.id)!;
    const date = nextQueueSlot({
      config: args.config,
      existing: pool,
      after: args.after,
      staggerOffsetMinutes: position * args.config.staggerMinutes,
    });
    pool.push(date);
    legs.push({ id: channel.id, date });
  });
  return legs;
}
