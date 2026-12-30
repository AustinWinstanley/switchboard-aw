import { afterEach, describe, expect, it } from 'vitest';
import { parseApiTime } from '../src/lib/apiTime';

const LONDON = 'Europe/London';
const NEW_YORK = 'America/New_York';
const SYDNEY = 'Australia/Sydney';

const parse = (value: string, timezone = LONDON) =>
  parseApiTime('startTime', value, timezone).toISOString();

describe('parseApiTime', () => {
  const hostTimezone = process.env.TZ;
  afterEach(() => {
    if (hostTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = hostTimezone;
  });

  describe.each([
    'UTC',
    'America/Los_Angeles',
    'Europe/London',
    'Australia/Adelaide',
    'Pacific/Auckland',
  ])('on a server running in %s', (serverTimezone) => {
    it.each([
      ['2027-02-10T14:00:00', LONDON, '2027-02-10T14:00:00.000Z'],
      ['2027-07-10T23:30:00', LONDON, '2027-07-10T22:30:00.000Z'],
      ['2027-02-10T14:00:00', NEW_YORK, '2027-02-10T19:00:00.000Z'],
      ['2027-07-10T14:00:00', NEW_YORK, '2027-07-10T18:00:00.000Z'],
      ['2027-02-10T14:00:00', SYDNEY, '2027-02-10T03:00:00.000Z'],
      ['2027-07-10T14:00:00', SYDNEY, '2027-07-10T04:00:00.000Z'],
    ])('reads %s as local time in %s', (value, timezone, expected) => {
      process.env.TZ = serverTimezone;
      // Proves the setting took effect, so the test cannot pass by accident.
      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(serverTimezone);

      expect(parse(value, timezone)).toBe(expected);
    });

    it('handles both clock changes', () => {
      process.env.TZ = serverTimezone;

      expect(() => parse('2027-03-28T01:30:00')).toThrow(/does not exist/);
      expect(parse('2027-10-31T01:30:00')).toBe('2027-10-31T00:30:00.000Z');
    });
  });

  it.each([
    ['2027-07-10T14:00:00Z', '2027-07-10T14:00:00.000Z'],
    ['2027-07-10T14:00:00+01:00', '2027-07-10T13:00:00.000Z'],
    ['2027-07-10T14:00:00-05:30', '2027-07-10T19:30:00.000Z'],
  ])('takes %s as the exact instant it names', (value, expected) => {
    expect(parse(value, NEW_YORK)).toBe(expected);
  });

  it.each(['2027-02-10T14:00', '2027-02-10T14:00:00.000', '2027-02-10T14:00:00.000000'])(
    'accepts %s, with seconds or fractions optional',
    (value) => {
      expect(parse(value)).toBe('2027-02-10T14:00:00.000Z');
    },
  );

  it.each([
    ['London', LONDON, '2027-03-28T01:00:00', '2027-03-28T02:00:00', '2027-03-28T01:00:00.000Z'],
    [
      'New York',
      NEW_YORK,
      '2027-03-14T02:30:00',
      '2027-03-14T03:00:00',
      '2027-03-14T07:00:00.000Z',
    ],
    ['Sydney', SYDNEY, '2027-10-03T02:30:00', '2027-10-03T03:00:00', '2027-10-02T16:00:00.000Z'],
  ])(
    'refuses times skipped when the clocks go forward in %s',
    (_, timezone, gap, next, instant) => {
      expect(() => parse(gap, timezone)).toThrow(
        `startTime ${gap} does not exist in ${timezone}, because the clocks go forward`,
      );
      expect(parse(next, timezone)).toBe(instant);
    },
  );

  it.each([
    ['London', LONDON, '2027-10-31T01:00:00', '2027-10-31T00:00:00.000Z'],
    ['New York', NEW_YORK, '2027-11-07T01:30:00', '2027-11-07T05:30:00.000Z'],
    ['Sydney', SYDNEY, '2027-04-04T02:30:00', '2027-04-03T15:30:00.000Z'],
  ])('uses the first of two when the clocks go back in %s', (_, timezone, value, expected) => {
    expect(parse(value, timezone)).toBe(expected);
  });

  it('can still name the second occurrence with an offset', () => {
    expect(parse('2027-10-31T01:30:00+00:00')).toBe('2027-10-31T01:30:00.000Z');
  });

  it.each([
    'December 12 2027 10:00',
    '2027-02-10',
    '2027-02-10 14:00:00',
    '10/02/2027 14:00',
    '1707570000000',
    '2027-02-30T10:00:00',
    '2027-02-30T10:00:00Z',
    '2027-13-01T10:00:00',
    '2027-02-10T24:00:00',
    '2027-02-10T10:60:00',
    '2027-02-10T10:00:60',
    '2027-02-10T10:00:00+25:00',
    '2027-02-10T10:00:00+01:75',
    '2027-02-10T10:00:00 Europe/London',
    'not a date',
  ])('refuses %s', (value) => {
    expect(() => parse(value)).toThrow(/^startTime must be a valid ISO 8601 date-time/);
  });
});
