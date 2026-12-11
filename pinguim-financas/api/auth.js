import crypto from 'node:crypto';
import { handle, auth, bad, loadUsers, saveUsers, hashPw, checkPw, newId, setSession, clearSession, publicUser } from '../lib/core.js';

const norm = (s) => String(s || '').trim().toLowerCase().slice(0, 80);
const same = (a, b) => { const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y); };
const DUMMY = hashPw('dummy-password');

export default handle(async (req, res) => {
  if (req.method === 'GET') { const a = await auth(req, res); if (a) res.json({ user: publicUser(a.user) }); return; }
  if (req.method !== 'POST') throw bad('Método não permitido.', 405);
  const { action } = req.body || {};

  if (action === 'logout') { clearSession(res); return res.json({ ok: true }); }

  if (action === 'login') {
    const login = norm(req.body.login), pw = String(req.body.password || '').slice(0, 200);
    if (!login || !pw) throw bad('Informe usuário e senha.');
    const db = await loadUsers();
    // First run: the master account comes from env vars and is created on its first login.
    if (!db.users.length && same(login, norm(process.env.MASTER_LOGIN)) && same(pw, String(process.env.MASTER_PASSWORD || ''))) {
      db.users.push({ id: newId(), login, name: 'Master', role: 'master', status: 'ativo', sv: 1, mustChange: true, fails: 0, createdAt: Date.now(), ...hashPw(pw) });
      await saveUsers(db);
    }
    const u = db.users.find((x) => x.login === login);
    if (u && u.lockUntil > Date.now()) throw bad('Muitas tentativas. Tente de novo em 15 minutos.', 429);
    const ok = u ? checkPw(pw, u) : (checkPw(pw, DUMMY), false);
    if (!ok) {
      if (u) { u.fails = (u.fails || 0) + 1; if (u.fails >= 5) { u.lockUntil = Date.now() + 15 * 60 * 1000; u.fails = 0; } await saveUsers(db); }
      await new Promise((r) => setTimeout(r, 400));
      throw bad('Usuário ou senha incorretos.', 401);
    }
    if (u.status !== 'ativo') throw bad('Seu acesso está bloqueado. Fale com o administrador.', 403);
    if (u.fails || u.lockUntil) { u.fails = 0; u.lockUntil = 0; await saveUsers(db); }
    setSession(res, u);
    return res.json({ user: publicUser(u) });
  }

  if (action === 'password') {
    const a = await auth(req, res); if (!a) return;
    const next = String(req.body.next || '');
    if (next.length < 8 || next.length > 200) throw bad('A nova senha precisa ter pelo menos 8 caracteres.');
    if (!checkPw(String(req.body.current || '').slice(0, 200), a.user)) throw bad('Senha atual incorreta.', 401);
    Object.assign(a.user, hashPw(next), { mustChange: false, sv: a.user.sv + 1 });
    await saveUsers(a.db);
    setSession(res, a.user);
    return res.json({ user: publicUser(a.user) });
  }
  throw bad('Ação inválida.');
});
