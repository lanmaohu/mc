import { ROLES } from '../roles.js';
import { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from '../passwordRules.js';
import { createHash } from 'node:crypto';
import { hash, Algorithm } from '@node-rs/argon2';

export const digest = value => createHash('sha256').update(String(value)).digest('hex');
export const pwConfig = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };
export const DAY = 86400000;
export const roles = ROLES.map(role => role.id);
export const fold = name => name.trim().normalize('NFKC').toUpperCase();
export class AccountError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function check(ok, message = '操作未完成，请重试', status) {
  if (!ok) throw new AccountError(message, status);
}
export function validName(name) {
  const value = String(name ?? '').trim();
  check(/^[\p{Script=Han}A-Za-z0-9_]{2,16}$/u.test(value) && value.length <= 16,
    '请输入 2–16 个汉字、字母、数字或下划线');
  return value;
}
export function password(value) {
  const length = typeof value === 'string' ? [...value].length : 0;
  check(length >= MIN_PASSWORD_LENGTH && length <= MAX_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR);
  return hash(value, pwConfig);
}
