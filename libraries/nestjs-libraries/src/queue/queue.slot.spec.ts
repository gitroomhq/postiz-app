import {
  DEFAULT_QUEUE_CONFIG,
  parseQueueConfig,
  validateQueueConfig,
  nextQueueSlot,
  assignQueueSet,
  QueueConfig,
} from './queue.slot';

// December in America/Denver is MST (UTC-7):
// 07:15 MST = 14:15Z, 10:15 MST = 17:15Z, 13:15 MST = 20:15Z.
const DENVER: QueueConfig = {
  ...DEFAULT_QUEUE_CONFIG,
  timezone: 'America/Denver',
};

const utc = (iso: string) => new Date(iso);

describe('queue.slot — Buffer-style queue assignment', () => {
  it('takes the next grid slot at or after the requested time', () => {
    const slot = nextQueueSlot({
      config: DENVER,
      existing: [],
      after: utc('2026-12-01T16:00:00Z'), // 09:00 MST
    });
    expect(slot.toISOString()).toBe('2026-12-01T17:15:00.000Z'); // 10:15 MST
  });

  it('pushes a post to a later grid slot when the nearest violates the gap', () => {
    const slot = nextQueueSlot({
      config: DENVER,
      existing: [utc('2026-12-01T17:15:00Z')], // 10:15 MST
      after: utc('2026-12-01T16:00:00Z'),
    });
    expect(slot.toISOString()).toBe('2026-12-01T20:15:00.000Z'); // 13:15 MST
  });

  it('rolls to the next day when no grid slot today respects the gap', () => {
    const slot = nextQueueSlot({
      config: DENVER,
      existing: [
        utc('2026-12-01T14:15:00Z'),
        utc('2026-12-01T17:15:00Z'),
        utc('2026-12-01T20:15:00Z'),
        utc('2026-12-01T23:45:00Z'),
        utc('2026-12-02T03:15:00Z'),
      ],
      after: utc('2026-12-01T13:00:00Z'), // 06:00 MST
    });
    expect(slot.toISOString()).toBe('2026-12-02T14:15:00.000Z'); // Dec 2, 07:15 MST
  });

  it('fans a set out with the stagger, one slot per channel', () => {
    const legs = assignQueueSet({
      config: DENVER,
      channels: [
        { id: 'facebook', existing: [] },
        { id: 'instagram', existing: [] },
        { id: 'threads', existing: [] },
      ],
      after: utc('2026-12-01T16:00:00Z'),
    });
    expect(legs.map((l) => l.date.toISOString())).toEqual([
      '2026-12-01T17:15:00.000Z',
      '2026-12-01T17:35:00.000Z',
      '2026-12-01T17:55:00.000Z',
    ]);
  });

  it('honors a configured daily cap and imposes none by default', () => {
    const capped: QueueConfig = { ...DENVER, dailyCap: 2 };
    const rolled = nextQueueSlot({
      config: capped,
      existing: [utc('2026-12-01T14:15:00Z'), utc('2026-12-01T20:15:00Z')],
      after: utc('2026-12-01T13:00:00Z'),
    });
    expect(rolled.toISOString()).toBe('2026-12-02T14:15:00.000Z');

    const uncapped = nextQueueSlot({
      config: DENVER,
      existing: [utc('2026-12-01T14:15:00Z'), utc('2026-12-01T20:15:00Z')],
      after: utc('2026-12-01T13:00:00Z'),
    });
    expect(uncapped.toISOString()).toBe('2026-12-01T17:15:00.000Z');
  });

  it('counts legs assigned in the same call as existing for their channel', () => {
    const legs = assignQueueSet({
      config: DENVER,
      channels: [
        { id: 'threads', existing: [] },
        { id: 'threads', existing: [] },
      ],
      after: utc('2026-12-01T16:00:00Z'),
    });
    expect(legs[0].date.toISOString()).toBe('2026-12-01T17:15:00.000Z');
    expect(legs[1].date.toISOString()).toBe('2026-12-01T20:35:00.000Z');
  });

  it('parses per-channel settings over the defaults and validates them', () => {
    const parsed = parseQueueConfig('{"gapMinutes":90,"timezone":"America/Denver"}');
    expect(parsed.gapMinutes).toBe(90);
    expect(parsed.grid).toEqual(DEFAULT_QUEUE_CONFIG.grid);
    expect(validateQueueConfig(parsed).ok).toBe(true);

    const bad = validateQueueConfig({
      grid: ['25:99'],
      gapMinutes: 0,
      dailyCap: -1,
      staggerMinutes: -5,
      timezone: 'UTC',
    });
    expect(bad.ok).toBe(false);
    expect(bad.errors.join(' ')).toMatch(/grid/);
    expect(bad.errors.join(' ')).toMatch(/gapMinutes/);
    expect(bad.errors.join(' ')).toMatch(/dailyCap/);
    expect(bad.errors.join(' ')).toMatch(/staggerMinutes/);
  });
});
