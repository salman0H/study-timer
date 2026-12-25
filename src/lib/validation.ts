import { latinDigits } from './jalali';
import type { SubjectCategory } from './types';
import type { Key } from './i18n';

export interface ValidationSuccess<T> {
  ok: true;
  data: T;
}

export interface ValidationFailure {
  ok: false;
  errors: Record<string, Key>;
}

export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

export interface SubjectFormValues {
  name: string;
  category: SubjectCategory;
  defaultBookTitle?: string;
  totalPages?: number;
  activityNote?: string;
}

export interface ExtraSessionFormValues {
  bookTitle?: string;
  pagesRead?: number;
  goldenQuote?: string;
}

function parseOptionalInt(raw: string, min: number, max: number): { valid: boolean; value?: number } {
  const clean = latinDigits(raw).trim();
  if (!clean) return { valid: true, value: undefined };
  if (!/^\d+$/.test(clean)) return { valid: false };
  const n = Number(clean);
  if (!Number.isInteger(n) || n < min || n > max) return { valid: false };
  return { valid: true, value: n };
}

/** Typed schema validation for creating a study subject or extracurricular activity. */
export function validateSubjectForm(input: {
  name: string;
  category: string;
  defaultBookTitle?: string;
  totalPages?: string;
  activityNote?: string;
}): ValidationResult<SubjectFormValues> {
  const errors: Record<string, Key> = {};
  const name = input.name.trim();
  const category: SubjectCategory = input.category === 'extra' ? 'extra' : 'study';

  if (!name) errors.name = 'errNameRequired';
  else if (name.length > 60) errors.name = 'errNameTooLong';

  let defaultBookTitle: string | undefined;
  let totalPages: number | undefined;
  let activityNote: string | undefined;

  if (category === 'extra') {
    const bt = (input.defaultBookTitle ?? '').trim();
    if (bt) defaultBookTitle = bt.slice(0, 140);

    const pages = parseOptionalInt(input.totalPages ?? '', 1, 50_000);
    if (!pages.valid) errors.totalPages = 'errPagesInvalid';
    else totalPages = pages.value;

    const note = (input.activityNote ?? '').trim();
    if (note) activityNote = note.slice(0, 300);
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      name,
      category,
      ...(defaultBookTitle ? { defaultBookTitle } : {}),
      ...(totalPages !== undefined ? { totalPages } : {}),
      ...(activityNote ? { activityNote } : {}),
    },
  };
}

/** Typed schema validation for post-session extracurricular notes (book, pages read, golden quote). */
export function validateExtraSessionForm(input: {
  bookTitle?: string;
  pagesRead?: string;
  goldenQuote?: string;
}): ValidationResult<ExtraSessionFormValues> {
  const errors: Record<string, Key> = {};
  const bookTitle = (input.bookTitle ?? '').trim().slice(0, 140) || undefined;
  const pages = parseOptionalInt(input.pagesRead ?? '', 0, 10_000);
  if (!pages.valid) errors.pagesRead = 'errPagesInvalid';
  const goldenQuote = (input.goldenQuote ?? '').trim().slice(0, 1000) || undefined;

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      ...(bookTitle ? { bookTitle } : {}),
      ...(pages.value !== undefined ? { pagesRead: pages.value } : {}),
      ...(goldenQuote ? { goldenQuote } : {}),
    },
  };
}
