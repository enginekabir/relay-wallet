// Optional pre-shared keys for local API clients. The map is fixed at startup.
function access(value) {
  const accounts = new Map();
  if (value === undefined) return (req, res, next) => {
    req.wallet = 'demo';
    next();
  };
  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('Invalid WALLET_KEYS');
  for (const [id, token] of Object.entries(parsed)) {
    if (!/^[a-z0-9_-]{1,40}$/.test(id) || typeof token !== 'string' ||
        !/^[a-zA-Z0-9_-]{32,128}$/.test(token) || accounts.has(token)) {
      throw Error('Invalid wallet or duplicate key');
    }
    accounts.set(token, id);
  }
  if (!accounts.size) throw Error('Empty wallet configuration');
  return (req, res, next) => {
    const match = /^Bearer ([a-zA-Z0-9_-]+)$/.exec(req.get('Authorization') || '');
    const wallet = match && accounts.get(match[1]);
    if (!wallet) return res.status(401).json({error:'Wallet key required'});
    req.wallet = wallet;
    next();
  };
}
module.exports = access;
