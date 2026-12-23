const { randomUUID } = require('node:crypto');

const plans = { small: 25000, standard: 50000, large: 100000 };
class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function atomic(pool, action) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const result = await action(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

function purchase(pool, wallet, key, { plan, phone } = {}) {
  if (typeof key !== 'string' || !/^[\w-]{8,96}$/.test(key) ||
      typeof plan !== 'string' || !Object.hasOwn(plans, plan) ||
      typeof phone !== 'string' || !/^0[789]\d{9}$/.test(phone)) {
    throw new RequestError(400, 'Invalid key, plan or demo phone');
  }
  return atomic(pool, async db => {
    const amount = plans[plan];
    const id = randomUUID();
    const inserted = await db.query(
      `INSERT INTO purchases(id,wallet,request_key,plan,phone,amount)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(wallet,request_key) DO NOTHING`,
      [id, wallet, key, plan, phone, amount]);
    if (!inserted.rowCount) {
      // A new statement sees the winning transaction after the unique index wait.
      const { rows: [original] } = await db.query(
        'SELECT id,status,phone,plan FROM purchases WHERE wallet=$1 AND request_key=$2',
        [wallet, key]);
      if (original.phone !== phone || original.plan !== plan) {
        throw new RequestError(409, 'Key already used for different purchase details');
      }
      return { id: original.id, status: original.status, replay: true };
    }
    const debit = await db.query(
      'UPDATE wallets SET balance=balance-$1 WHERE id=$2 AND balance >= $1',
      [amount, wallet]);
    if (!debit.rowCount) throw new RequestError(409, 'Insufficient funds');
    await db.query("INSERT INTO entries VALUES ($1,'debit',$2)", [id, -amount]);
    return { id, status: 'pending', replay: false };
  });
}

async function reconcile(pool, wallet, id) {
  // Lookup by the original reference before taking any local row lock.
  const { rows: [result] } = await pool.query(
    'SELECT outcome FROM provider_results WHERE reference=$1', [id]);
  return atomic(pool, async db => {
    const { rows: [order] } = await db.query(
      'SELECT status,amount FROM purchases WHERE wallet=$1 AND id=$2 FOR UPDATE', [wallet, id]);
    if (!order) throw new RequestError(404, 'Unknown purchase');
    if (order.status !== 'pending' || !result) return { id, status: order.status };
    const status = result.outcome === 'success' ? 'completed' : 'refunded';
    if (status === 'refunded') {
      await db.query('UPDATE wallets SET balance=balance+$1 WHERE id=$2', [order.amount, wallet]);
      await db.query("INSERT INTO entries VALUES ($1,'refund',$2)", [id, order.amount]);
    }
    await db.query('UPDATE purchases SET status=$1,resolved_at=now() WHERE id=$2', [status, id]);
    return { id, status };
  });
}

module.exports = { purchase, reconcile, RequestError, plans };
