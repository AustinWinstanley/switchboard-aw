function flag(name: string, fallback = false): boolean {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return raw === 'true' || raw === '1';
}

export const featureFlags = {
  /** Text reminders an hour before a booking starts. */
  smsReminders: flag('FEATURE_SMS_REMINDERS'),
};
