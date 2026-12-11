import { toJalaali, toGregorian, isValidJalaaliDate } from 'jalaali-js';

export interface JDate {
  jy: number;
  jm: number;
  jd: number;
}

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

/** Converts Persian/Arabic digits to Latin digits. */
export const latinDigits = (s: string) =>
  s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export const toJ = (d: Date): JDate => toJalaali(d);

export function jToDate(j: JDate, hhmm = '00:00'): Date {
  const g = toGregorian(j.jy, j.jm, j.jd);
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(g.gy, g.gm - 1, g.gd, h || 0, m || 0);
}

/** Parses "1405-09-21", "1405/9/21" or Persian-digit variants. */
export function parseJ(input: string): JDate | null {
  const m = latinDigits(input.trim()).match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (!m) return null;
  const [jy, jm, jd] = m.slice(1).map(Number);
  return isValidJalaaliDate(jy, jm, jd) ? { jy, jm, jd } : null;
}

export const formatJ = (j: JDate, sep = '/') => `${j.jy}${sep}${pad(j.jm)}${sep}${pad(j.jd)}`;

export const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function startOfDay(d: Date | number): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/** Jalali week starts on Saturday. */
export function startOfWeek(d: Date | number): Date {
  const day = startOfDay(d);
  return addDays(day, -((day.getDay() + 1) % 7));
}

export const dayDiff = (a: Date, b: Date) => Math.round((startOfDay(a).getTime() - startOfDay(b).getTime()) / DAY);
