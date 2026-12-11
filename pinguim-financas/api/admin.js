import { handle, auth, bad, saveUsers, remove, hashPw, tempPassword, newId, publicUser } from '../lib/core.js';

// Master only. It manages accounts and never reads anyone's financial data.
export default handle(async (req, res) => {
  const a = await auth(req, res); if (!a) return;
  if (a.user.role !== 'master') throw bad('Apenas a conta master.', 403);
  const { db } = a;
  if (req.method === 'GET') return res.json({ users: db.users.map(publicUser) });
  if (req.method !== 'POST') throw bad('Método não permitido.', 405);
  const { action, id } = req.body || {};

  if (action === 'create') {
    const name = String(req.body.name || '').trim().slice(0, 60);
    const login = String(req.body.login || '').trim().toLowerCase().slice(0, 80);
    if (name.length < 2) throw bad('Informe o nome.');
    if (!/^[\w.+@-]{3,80}$/.test(login)) throw bad('Login: 3 a 80 caracteres, sem espaços (pode ser um e-mail).');
    if (db.users.some((u) => u.login === login)) throw bad('Já existe uma conta com esse login.');
    if (db.users.length >= 500) throw bad('Limite de contas atingido.');
    const pw = tempPassword();
    db.users.push({ id: newId(), login, name, role: 'user', status: 'ativo', sv: 1, mustChange: true, fails: 0, createdAt: Date.now(), ...hashPw(pw) });
    await saveUsers(db);
    return res.json({ users: db.users.map(publicUser), tempPassword: pw });
  }

  const u = db.users.find((x) => x.id === id);
  if (!u) throw bad('Conta não encontrada.', 404);
  if (u.role === 'master') throw bad('A conta master não pode ser alterada aqui.');
  let tempPw;
  if (action === 'status') { u.status = u.status === 'ativo' ? 'bloqueado' : 'ativo'; u.sv++; }
  else if (action === 'reset') { tempPw = tempPassword(); Object.assign(u, hashPw(tempPw), { mustChange: true, sv: u.sv + 1, fails: 0, lockUntil: 0 }); }
  else if (action === 'delete') { await remove('u/' + u.id); db.users = db.users.filter((x) => x.id !== u.id); }
  else throw bad('Ação inválida.');
  await saveUsers(db);
  return res.json({ users: db.users.map(publicUser), tempPassword: tempPw });
});
