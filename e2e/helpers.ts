import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'Switchboard123!';
export const MEMBER = { email: 'member@harborpine.example.com', name: 'Theo Lindqvist' };
export const ADMIN = { email: 'admin@harborpine.example.com', name: 'Marcus Oyelaran' };
export const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://localhost:8025';

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Resources' })).toBeVisible();
}

/** A weekday after the seeded bookings end, so the slot is always free. */
export function freeDate(): string {
  const earliest = new Date('2027-02-08T12:00:00Z').getTime();
  const base = Math.max(Date.now() + 14 * 86_400_000, earliest);
  const date = new Date(base + Math.floor(Math.random() * 150) * 86_400_000);
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date.toISOString().slice(0, 10);
}
