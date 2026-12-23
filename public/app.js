const el = id => document.getElementById(id);
const money = kobo => (kobo / 100).toLocaleString('en-NG', { style: 'currency', currency: 'NGN' });
let token = '';
function auth() { return token ? { Authorization: 'Bearer ' + token } : {}; }
async function send(path, body = {}, key) {
  const headers = { ...auth(), 'Content-Type': 'application/json' };
  if (key) headers['Idempotency-Key'] = key;
  const response = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) throw Error(data.error);
  return data;
}
async function run(task) {
  document.querySelectorAll('button').forEach(b => b.disabled = true);
  try { el('notice').textContent = await task(); }
  catch (err) { el('notice').textContent = err.message; }
  finally {
    try { await refresh(); } catch { el('notice').textContent = 'Unable to refresh. Reload before making another purchase.'; }
    document.querySelectorAll('button').forEach(b => b.disabled = false);
  }
}
function buy(count) {
  const key = crypto.randomUUID();
  const payload = { phone: '08000000000', plan: el('plan').value };
  return run(async () => {
    const replies = await Promise.all(Array.from({ length: count }, () => send('/purchases', payload, key)));
    return 'Requests: ' + count + ' · Debits: ' + replies.filter(r => !r.replay).length +
      ' · Replays: ' + replies.filter(r => r.replay).length;
  });
}
async function refresh() {
  const response = await fetch('/wallet', {headers: auth()});
  if (response.status === 401) {
    el('login').hidden = false;
    el('order').hidden = true;
    el('notice').textContent = 'Enter a valid local wallet key to continue.';
    return;
  }
  if (!response.ok) throw Error('Cannot reach the wallet');
  el('login').hidden = true;
  el('order').hidden = false;
  const { balance, purchases } = await response.json();
  const metrics = await (await fetch('/metrics', {headers: auth()})).json();
  el('metrics').textContent = 'Pending: ' + metrics.pending + '   /   Refunds: ' + metrics.refunds +
    '   /   Ledger difference: ' + money(metrics.drift_kobo);
  el('balance').textContent = money(balance);
  el('history').replaceChildren();
  if (!purchases) el('history').textContent = 'Your first purchase will appear here.';
  for (const p of purchases || []) {
    const row = document.createElement('article');
    const info = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = p.status + ' · ' + money(p.amount);
    const reference = document.createElement('small');
    reference.textContent = new Date(p.created_at).toLocaleTimeString() + ' · ' + p.id;
    info.append(title, reference);
    row.append(info);
    if (p.status === 'pending') {
      const actions = document.createElement('div');
      for (const [label, outcome] of [['Success','success'],['Failure','failure'],['Check ×12',null]]) {
        const button = document.createElement('button');
        button.textContent = label;
        button.onclick = () => run(async () => {
          if (outcome) await send('/simulator/' + p.id, { outcome });
          const results = await Promise.all(Array.from({ length: 12 }, () => send('/purchases/' + p.id + '/reconcile')));
          return '12 concurrent status checks · ' + results[0].status;
        });
        actions.append(button, ' ');
      }
      row.append(actions);
    }
    el('history').append(row);
  }
}
el('login').onsubmit = e => {
  e.preventDefault();
  token = el('key').value;
  el('key').value = '';
  run(async () => 'Wallet unlocked for this page.');
};
el('order').onsubmit = e => { e.preventDefault(); buy(1); };
el('race').onclick = () => buy(20);
refresh().catch(() => { el('notice').textContent = 'Cannot reach the wallet.'; });
