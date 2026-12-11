import { handle, auth, bad, load, save, newId } from '../lib/core.js';
import { clean } from '../lib/validate.js';

const MAX = 20000;

// The blob name comes only from the session, never from the request: nobody can reach another user's data.
export default handle(async (req, res) => {
  const a = await auth(req, res); if (!a) return;
  const name = 'u/' + a.user.id;
  const doc = await load(name, { items: [] });
  if (req.method === 'GET') return res.json({ items: doc.items });
  if (req.method === 'POST') {
    const batch = req.body?.items;
    if (!Array.isArray(batch) || !batch.length || batch.length > 50) throw bad('Lote inválido.');
    const out = batch.map((f) => {
      const id = typeof f.id === 'string' && /^[\w-]{8,40}$/.test(f.id) && doc.items.some((x) => x.id === f.id) ? f.id : newId();
      return { id, ...clean(f) };
    });
    for (const it of out) { const i = doc.items.findIndex((x) => x.id === it.id); if (i >= 0) doc.items[i] = it; else doc.items.push(it); }
    if (doc.items.length > MAX) throw bad('Limite de registros atingido: apague lançamentos antigos.');
    await save(name, doc);
    return res.json({ items: out });
  }
  if (req.method === 'DELETE') {
    const id = String(req.query.id || '');
    doc.items = doc.items.filter((x) => x.id !== id);
    await save(name, doc);
    return res.json({ ok: true });
  }
  throw bad('Método não permitido.', 405);
});
