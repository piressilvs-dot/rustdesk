import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';

const need = (k) => { const v = process.env[k]; if (!v || v.length < 16) throw new Error(`env ${k} missing`); return v; };
const WEEK = 7 * 24 * 3600 * 1000;

// Private Postgres (Neon). Each user's data is one JSON row keyed by 'u/<id>'; the key always comes from the session.
// shortcut: last write wins if two devices save at the same instant, move items to their own rows if that ever matters.
let sqlc, ready;
const db = () => (sqlc ??= neon(need('DATABASE_URL')));
const init = () => (ready ??= db()`create table if not exists docs (name text primary key, body jsonb not null, updated_at timestamptz not null default now())`.catch((e) => { ready = null; throw e; }));
export async function load(name, fallback) {
  await init();
  const rows = await db()`select body from docs where name = ${name}`;
  return rows[0]?.body ?? fallback;
}
export async function save(name, obj) {
  await init();
  await db()`insert into docs (name, body) values (${name}, ${JSON.stringify(obj)}::jsonb) on conflict (name) do update set body = excluded.body, updated_at = now()`;
}
export async function remove(name) {
  await init();
  await db()`delete from docs where name = ${name}`;
}

export const loadUsers = () => load('users', { users: [] });
export const saveUsers = (db) => save('users', db);

export function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex') };
}
export function checkPw(pw, u) {
  const h = Buffer.from(hashPw(pw, u.salt).hash, 'hex');
  return crypto.timingSafeEqual(h, Buffer.from(u.hash, 'hex'));
}
export const tempPassword = () => crypto.randomBytes(9).toString('base64url');
export const newId = () => crypto.randomUUID();

const b64 = (s) => Buffer.from(s).toString('base64url');
const mac = (p) => crypto.createHmac('sha256', need('SESSION_SECRET')).update(p).digest('base64url');
export function setSession(res, u) {
  const p = b64(JSON.stringify({ u: u.id, s: u.sv, e: Date.now() + WEEK }));
  res.setHeader('Set-Cookie', `pf_s=${p}.${mac(p)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${WEEK / 1000}`);
}
export const clearSession = (res) => res.setHeader('Set-Cookie', 'pf_s=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
function readSession(req) {
  const m = /(?:^|;\s*)pf_s=([\w-]+)\.([\w-]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const good = Buffer.from(mac(m[1])), got = Buffer.from(m[2]);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  const s = JSON.parse(Buffer.from(m[1], 'base64url').toString());
  return s.e > Date.now() ? s : null;
}

export const publicUser = (u) => ({ id: u.id, name: u.name, login: u.login, role: u.role, status: u.status, mustChange: !!u.mustChange, createdAt: u.createdAt });

// Returns {user, db} or sends 401 and returns null. Blocked users and changed passwords end every session (sv).
export async function auth(req, res) {
  const s = readSession(req);
  if (s) {
    const db = await loadUsers();
    const user = db.users.find((u) => u.id === s.u);
    if (user && user.status === 'ativo' && user.sv === s.s) return { user, db };
  }
  clearSession(res);
  res.status(401).json({ error: 'Faça login.' });
  return null;
}

// Mutating requests must be same-origin JSON (CSRF guard on top of SameSite=Lax).
export function guard(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') return true;
  const origin = req.headers.origin;
  if ((origin && new URL(origin).host !== req.headers.host) || !String(req.headers['content-type'] || '').startsWith('application/json')) {
    res.status(403).json({ error: 'Requisição recusada.' });
    return false;
  }
  return true;
}

export function handle(fn) {
  return async (req, res) => {
    try { if (guard(req, res)) await fn(req, res); }
    catch (e) { console.error(e); if (!res.headersSent) res.status(e.status || 500).json({ error: e.status ? e.message : 'Erro no servidor. Tente de novo.' }); }
  };
}
export function bad(msg, status = 400) { const e = new Error(msg); e.status = status; return e; }
