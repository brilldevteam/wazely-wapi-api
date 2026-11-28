import test from 'node:test';
import assert from 'node:assert/strict';
import { isOpenAt, validateWorkingHours, workingHoursToSchedule } from '../utils/working-hours.js';

const week = (changes = {}) => ({
  timezone: 'Asia/Qatar',
  is_holiday_mode: false,
  monday: { status: 'opened', hours: [{ from: '09:00', to: '17:00' }] },
  tuesday: { status: 'closed', hours: [] },
  wednesday: { status: 'closed', hours: [] },
  thursday: { status: 'closed', hours: [] },
  friday: { status: 'closed', hours: [] },
  saturday: { status: 'closed', hours: [] },
  sunday: { status: 'closed', hours: [] },
  ...changes
});

test('no saved schedule is treated as open', () => assert.equal(isOpenAt(null), true));
test('holiday mode is always closed', () => assert.equal(isOpenAt(week({ is_holiday_mode: true }), new Date('2026-11-23T08:00:00Z')), false));
test('Qatar business hours use the configured timezone', () => assert.equal(isOpenAt(week(), new Date('2026-11-23T08:00:00Z')), true));
test('a normal range excludes its closing boundary', () => assert.equal(isOpenAt(week(), new Date('2026-11-23T14:00:00Z')), false));
test('overnight hours include the opening evening', () => assert.equal(isOpenAt(week({ monday: { status: 'opened', hours: [{ from: '20:00', to: '02:00' }] } }), new Date('2026-11-23T18:00:00Z')), true));
test('overnight hours include the following morning', () => assert.equal(isOpenAt(week({ monday: { status: 'opened', hours: [{ from: '20:00', to: '02:00' }] } }), new Date('2026-11-23T22:00:00Z')), true));
test('an open day with no ranges is open all day', () => assert.equal(isOpenAt(week({ monday: { status: 'opened', hours: [] } }), new Date('2026-11-23T20:59:00Z')), true));
test('23:59 end time covers the final minute', () => assert.equal(isOpenAt(week({ monday: { status: 'opened', hours: [{ from: '00:00', to: '23:59' }] } }), new Date('2026-11-23T20:59:00Z')), true));
test('invalid timezones are rejected', () => assert.match(validateWorkingHours(week({ timezone: 'Not/AZone' })), /timezone/i));
test('invalid time values are rejected', () => assert.match(validateWorkingHours(week({ monday: { status: 'opened', hours: [{ from: '25:00', to: '17:00' }] } })), /invalid time/i));
test('more than two ranges are rejected', () => assert.match(validateWorkingHours(week({ monday: { status: 'opened', hours: [{ from: '08:00', to: '09:00' }, { from: '10:00', to: '11:00' }, { from: '12:00', to: '13:00' }] } })), /more than 2/i));
test('overlapping ranges on one day are rejected', () => assert.match(validateWorkingHours(week({ monday: { status: 'opened', hours: [{ from: '09:00', to: '13:00' }, { from: '12:00', to: '17:00' }] } })), /overlapping/i));
test('overnight ranges cannot overlap the next day', () => assert.match(validateWorkingHours(week({ monday: { status: 'opened', hours: [{ from: '20:00', to: '06:00' }] }, tuesday: { status: 'opened', hours: [{ from: '05:00', to: '09:00' }] } })), /overlapping/i));
test('same start and end represents an all-day schedule', () => {
  const schedule = workingHoursToSchedule(week({ monday: { status: 'opened', hours: [{ from: '00:00', to: '00:00' }] } }));
  assert.deepEqual(schedule.monday.ranges, [{ start: '00:00', end: '24:00' }]);
});
