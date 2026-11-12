import { z } from 'zod';
import { isDate, isTime } from './dates.js';
import { bad } from './errors.js';

const blank = (v) => (v === '' || v === undefined || v === null ? null : v);
export const date = z.string().refine(isDate, 'must be a valid date (YYYY-MM-DD)');
export const dateOpt = z.preprocess(blank, date.nullable());
export const time = z.string().refine(isTime, 'must be a time like 09:30');
export const text = (max = 3000) => z.string().trim().max(max);
export const textReq = (max = 3000) => z.string().trim().min(1, 'is required').max(max);
export const textOpt = (max = 3000) => z.preprocess(blank, z.string().trim().max(max).nullable());
export const id = z.coerce.number().int().positive();
export const idOpt = z.preprocess(blank, z.coerce.number().int().positive().nullable());
export const idList = z.preprocess((v) => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]), z.array(z.coerce.number().int().positive()).max(50));
export const bool = z.preprocess((v) => (v === 'true' || v === 'on' || v === 1 || v === '1' ? true : v === 'false' || v === 'off' || v === 0 || v === '0' ? false : v), z.boolean());

export function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const i = r.error.issues[0];
    const field = i.path.join('.').replace(/_/g, ' ');
    throw bad(`${field ? field.charAt(0).toUpperCase() + field.slice(1) + ' ' : ''}${i.message}`.replace('Invalid input: expected', 'must be').trim(), r.error.issues.map((x) => ({ field: x.path.join('.'), message: x.message })));
  }
  return r.data;
}
export const asInt = (v, d = null) => { const n = Number(v); return Number.isInteger(n) ? n : d; };
