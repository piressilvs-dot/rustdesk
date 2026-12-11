import { bad } from './core.js';

const CATS = ['Moradia', 'Mercado', 'Transporte', 'Restaurantes', 'Saúde', 'Educação', 'Lazer', 'Assinaturas', 'Compras', 'Contas', 'Outros'];
const INCATS = ['Salário', 'Freelance', 'Investimentos', 'Outros'];
const txt = (v, n) => String(v ?? '').trim().slice(0, n);
const val = (v) => { const x = Math.round(Number(v) * 100) / 100; if (!(x > 0 && x < 1e9)) throw bad('Valor inválido.'); return x; };
const date = (v) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) throw bad('Data inválida.'); return v; };
const month = (v) => /^\d{4}-\d{2}$/.test(v);

// Same rules as the page's clean(): the server never trusts the browser's copy.
export function clean(f) {
  const k = f?.k;
  if (k === 'tx') {
    const t = f.t === 'in' ? 'in' : 'out';
    const desc = txt(f.desc, 80); if (!desc) throw bad('Descreva o lançamento.');
    if (!(t === 'in' ? INCATS : CATS).includes(f.cat)) throw bad('Categoria inválida.');
    return { k, t, desc, cat: f.cat, v: val(f.v), d: date(f.d), at: Number(f.at) || Date.now() };
  }
  if (k === 'bud') { if (!CATS.includes(f.cat)) throw bad('Categoria inválida.'); return { k, cat: f.cat, lim: val(f.lim) }; }
  if (k === 'goal') {
    const name = txt(f.name, 60); if (!name) throw bad('Dê um nome à meta.');
    return { k, name, target: val(f.target), saved: Math.min(Math.max(0, Number(f.saved) || 0), 1e9), due: f.due ? date(f.due) : '' };
  }
  if (k === 'bill') {
    const desc = txt(f.desc, 60); if (!desc) throw bad('Descreva a conta.');
    const day = Math.trunc(Number(f.day)); if (!(day >= 1 && day <= 31)) throw bad('Dia entre 1 e 31.');
    if (!CATS.includes(f.cat)) throw bad('Categoria inválida.');
    return { k, desc, v: val(f.v), day, cat: f.cat, paid: (Array.isArray(f.paid) ? f.paid : []).filter(month).slice(-24) };
  }
  throw bad('Tipo inválido.');
}
