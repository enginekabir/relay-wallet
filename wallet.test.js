const request = require('supertest');
const { Pool } = require('pg');
const { createApp, schema } = require('./server');
const { randomUUID } = require('node:crypto');
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to a demo database');
const namespace = 'test_' + randomUUID().replaceAll('-', '');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, options: '-c search_path=' + namespace });
const logs = [];
const api = request(createApp(pool, line => logs.push(line)));
const phone = '08000000000';
const buy = (key = 'sample-key', plan = 'standard') =>
  api.post('/purchases').set('Idempotency-Key', key).send({ plan, phone });
const check = id => api.post('/purchases/' + id + '/reconcile').send({});
const resolve = (id, outcome) => api.post('/simulator/' + id).send({ outcome });
const state = async () => (await api.get('/wallet').expect(200)).body;

beforeAll(async () => {
  await pool.query('CREATE SCHEMA ' + namespace);
  await pool.query(schema);
});
beforeEach(async () => {
  await pool.query("TRUNCATE wallets CASCADE; INSERT INTO wallets VALUES ('demo',500000)");
  logs.length = 0;
});
afterAll(async () => {
  try { await pool.query('DROP SCHEMA IF EXISTS ' + namespace + ' CASCADE'); }
  finally { await pool.end(); }
});

test('20 simultaneous retries share a single debit and ID', async () => {
  const replies = await Promise.all(Array.from({length:20}, () => buy()));
  expect(replies.filter(r => r.status === 201)).toHaveLength(1);
  expect(replies.filter(r => r.status === 200)).toHaveLength(19);
  expect(new Set(replies.map(r => r.body.id)).size).toBe(1);
  expect((await state()).balance).toBe(450000);
  expect((await pool.query('SELECT delta FROM entries')).rows).toEqual([{ delta: -50000 }]);
  expect(logs.join()).not.toContain(phone);
  expect(logs.join()).not.toContain('sample-key');
});
test('changed payload cannot reuse a key', async () => {
  await buy().expect(201);
  await buy('sample-key','large').expect(409);
  expect((await state()).balance).toBe(450000);
});
test('independent purchases cannot overdraw and failed orders roll back', async () => {
  const attempts = await Promise.all(Array.from({length:8}, (_,i) => buy('purchase-'+i,'large')));
  expect(attempts.filter(r => r.status === 409)).toHaveLength(3);
  const snapshot = await state();
  expect(snapshot.balance).toBe(0);
  expect(snapshot.purchases).toHaveLength(5);
});
test('unknown status stays pending, later success is visible on replay', async () => {
  const { body: { id } } = await buy();
  expect((await check(id)).body.status).toBe('pending');
  await resolve(id,'success').expect(204);
  await check(id).expect(200, { id, status: 'completed' });
  await buy().expect(200, { id, status:'completed', replay:true });
  await resolve(id,'failure').expect(409);
  expect((await state()).balance).toBe(450000);
});
test('concurrent reconciliation refunds a confirmed failure once', async () => {
  const { body: { id } } = await buy();
  await resolve(id,'failure').expect(204);
  await Promise.all(Array.from({length:12}, () => check(id).expect(200,{id,status:'refunded'})));
  expect((await state()).balance).toBe(500000);
  expect((await pool.query("SELECT delta FROM entries WHERE kind='refund'")).rows).toEqual([{delta:50000}]);
});
test('invalid inputs never debit the wallet', async () => {
  await buy('bad').expect(400);
  await buy('sample-key','unknown').expect(400);
  await check(randomUUID()).expect(404);
  expect((await state()).balance).toBe(500000);
});
test('a failed ledger insert rolls back the balance and key', async () => {
  await pool.query('ALTER TABLE entries ADD CONSTRAINT fault CHECK (false)');
  try {
    await buy().expect(500, { error:'Unable to process request' });
    expect((await state()).balance).toBe(500000);
  } finally {
    await pool.query('ALTER TABLE entries DROP CONSTRAINT fault');
  }
  await buy().expect(201);
});

test('keys isolate wallet reads, replays, metrics and provider operations', async () => {
  const a = 'a'.repeat(40), b = 'b'.repeat(40);
  const secured = request(createApp(pool, line => logs.push(line), JSON.stringify({alice:a,bob:b})));
  const auth = (req, key) => req.set('Authorization','Bearer ' + key);
  await secured.get('/wallet').expect(401);
  await auth(secured.get('/metrics'),'wrong').expect(401);
  const order = key => auth(secured.post('/purchases'),key)
    .set('Idempotency-Key','shared-key').send({phone, plan:'small'}).expect(201);
  const {body:{id}} = await order(a);
  expect((await auth(secured.get('/wallet'),b)).body.balance).toBe(500000);
  await auth(secured.post('/simulator/'+id),b).send({outcome:'failure'}).expect(409);
  await auth(secured.post('/purchases/'+id+'/reconcile'),b).send({}).expect(404);
  expect((await order(b)).body.id).not.toBe(id);
  expect((await auth(secured.get('/metrics'),a)).body).toMatchObject({pending:1,drift_kobo:0});
  expect(logs.join()).not.toContain(a);
});

test('invalid authentication configuration fails closed', () => {
  for (const config of ['{}','{"demo":"short"}','null']) {
    expect(() => createApp(pool, console.log, config)).toThrow();
  }
});

test('ledger drift reports a discrepancy and tracks pending and refunded purchases', async () => {
  const { body: { id } } = await buy();
  await resolve(id, 'failure').expect(204);
  await check(id).expect(200);
  expect((await api.get('/metrics')).body).toMatchObject({pending:0, refunds:1, drift_kobo:0});
  await pool.query("UPDATE wallets SET balance=balance-50 WHERE id='demo'");
  expect((await api.get('/metrics')).body.drift_kobo).toBe(-50);
});
