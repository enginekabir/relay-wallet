const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { Pool } = require('pg');
const { createApp, schema } = require('./server');

async function run() {
  if (!process.env.DATABASE_URL) throw Error('Set DATABASE_URL for a disposable database');
  const namespace = 'bench_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: '-c search_path=' + namespace });
  const server = createApp(pool, () => {}).listen(0,'127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    await pool.query('CREATE SCHEMA ' + namespace);
    await pool.query(schema);
    const durations = [];
    const ids = new Set();
    const start = performance.now();
    for (let batch = 0; batch < 20; batch++) {
      const key = randomUUID();
      const replies = await Promise.all(Array.from({length:25}, async () => {
        const t = performance.now();
        const response = await fetch(base + '/purchases', {
          method:'POST', headers:{'Content-Type':'application/json','Idempotency-Key':key},
          body: JSON.stringify({plan:'small', phone:'08000000000'})
        });
        const data = await response.json();
        durations.push(performance.now()-t);
        return { code:response.status, id:data.id };
      }));
      assert.equal(replies.filter(r => r.code === 201).length, 1);
      assert.equal(replies.filter(r => r.code === 200).length, 24);
      assert.equal(new Set(replies.map(r => r.id)).size, 1);
      ids.add(replies[0].id);
    }
    const elapsed = performance.now()-start;
    const {rows:[row]} = await pool.query(`SELECT balance,
      (SELECT count(*)::int FROM entries WHERE kind='debit') AS debits,
      (SELECT count(*)::int FROM purchases) AS orders FROM wallets WHERE id='demo'`);
    assert.deepEqual(row, {balance:0, debits:20, orders:20});
    assert.equal(ids.size,20);
    durations.sort((a,b) => a-b);
    const percentile = p => +durations[Math.ceil(durations.length*p)-1].toFixed(2);
    console.log(JSON.stringify({
      source:'Local loopback HTTP, synthetic requests, logging disabled',
      node: process.version, postgres:(await pool.query('SHOW server_version')).rows[0].server_version,
      batches:20, concurrency:25, requests:durations.length, replays:durations.length-ids.size,
      ...row, elapsed_ms:+elapsed.toFixed(2), requests_per_second:+(durations.length*1000/elapsed).toFixed(1),
      p50_ms:percentile(0.5), p95_ms:percentile(0.95), p99_ms:percentile(0.99)
    }, null, 2));
  } finally {
    server.close();
    try { await pool.query('DROP SCHEMA IF EXISTS ' + namespace + ' CASCADE'); }
    finally { await pool.end(); }
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
