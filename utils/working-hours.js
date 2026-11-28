import { isInsideShift, isValidTimezone, SHIFT_DAYS, START_TIME_RE, END_TIME_RE, validateShiftSchedule } from './agent-shift.js';

/**
 * Business working hours ("Predefined Actions → Working Hours").
 *
 * Stored per WhatsApp account as { timezone, is_holiday_mode, monday: { status, hours: [{ from, to }] }, ... }.
 * The open/closed check reuses the agent-shift time logic, so working hours get the same
 * timezone and overnight-range handling (e.g. 20:00 → 02:00) as agent shifts.
 */

// Saved hours from before the timezone setting existed keep using the server's clock,
// exactly as they did before, until the business picks a timezone.
export const SERVER_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const MAX_RANGES_PER_DAY = 2;
// The time picker stops at 23:59, so "to 23:59" means "until the end of the day".
const END_OF_DAY_PICKER_VALUE = '23:59';
const ALL_DAY = Object.freeze({ start: '00:00', end: '24:00' });

const toRange = ({ from, to }) => {
  // A range that starts and ends at the same time covers the whole day.
  if (from === to) return { ...ALL_DAY };
  return { start: from, end: to === END_OF_DAY_PICKER_VALUE ? '24:00' : to };
};

/** Converts saved working hours into the agent-shift schedule shape. */
export const workingHoursToSchedule = (workingHours) => {
  const timezone = workingHours?.timezone && isValidTimezone(workingHours.timezone) ? workingHours.timezone : SERVER_TIMEZONE;
  const schedule = { status: 'active', deleted_at: null, timezone };
  for (const day of SHIFT_DAYS) {
    const config = workingHours?.[day];
    const opened = config?.status === 'opened';
    const hours = Array.isArray(config?.hours) ? config.hours.filter((range) => range?.from && range?.to) : [];
    // An open day with no hours listed is open all day (same as before).
    schedule[day] = { enabled: opened, ranges: opened ? (hours.length ? hours.map(toRange) : [{ ...ALL_DAY }]) : [] };
  }
  return schedule;
};

/** True when the business is open at `at`. No working hours saved = always open. */
export const isOpenAt = (workingHours, at = new Date()) => {
  if (!workingHours) return true;
  if (workingHours.is_holiday_mode) return false;
  return isInsideShift(workingHoursToSchedule(workingHours), at);
};

/** Returns an error message for an invalid working-hours payload, or null when it is valid. */
export const validateWorkingHours = (payload) => {
  if (payload.timezone !== undefined && payload.timezone !== null && payload.timezone !== '') {
    if (typeof payload.timezone !== 'string' || !isValidTimezone(payload.timezone)) return 'Invalid timezone';
  }
  for (const day of SHIFT_DAYS) {
    const config = payload[day];
    if (config === undefined) continue;
    if (!config || typeof config !== 'object') return `${day} is invalid`;
    if (config.status !== undefined && !['opened', 'closed'].includes(config.status)) return `${day} status must be opened or closed`;
    if (config.hours === undefined) continue;
    if (!Array.isArray(config.hours)) return `${day} hours must be a list`;
    if (config.hours.length > MAX_RANGES_PER_DAY) return `${day} cannot have more than ${MAX_RANGES_PER_DAY} time ranges`;
    for (const range of config.hours) {
      if (!START_TIME_RE.test(range?.from || '') || !END_TIME_RE.test(range?.to || '')) return `${day} contains an invalid time`;
    }
  }

  const schedule = workingHoursToSchedule({
    ...payload,
    timezone: payload.timezone || SERVER_TIMEZONE
  });
  const shiftValidationError = validateShiftSchedule({
    name: 'Working hours',
    timezone: schedule.timezone,
    status: 'active',
    ...Object.fromEntries(SHIFT_DAYS.map((day) => [day, schedule[day]]))
  });
  if (shiftValidationError) {
    return shiftValidationError.replace(' ranges must be an array', ' hours must be a list');
  }
  return null;
};
