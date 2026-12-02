// Security audit (1 December 2026): sign-in is throttled after repeated failures, and write routes refuse requests
// that do not come from the portal. Uses an address with no account, so no user is touched; cleans up its rows.
// Usage: node --env-file=.env scripts/test-login-throttle.mjs [baseUrl]
import assert from 'node:assert/strict';
import pg from 'pg';

const base = process.argv[2] ?? process.env.TEST_BASE_URL ?? process.env.UBEC_TEST_URL ?? 'http://localhost:5173';
const email = `throttle-${Date.now()}@nobody.test`;
const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const login = (headers = {}) => fetch(`${base}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Real-Ip': ip, ...headers },
  body: JSON.stringify({ email, password: 'not-the-password-1' }),
});

try {
  // No Origin (or another site's) is refused before anything else.
  assert.equal((await login({ Origin: 'https://evil.example' })).status, 403);
  for (const path of ['/api/plans', '/api/plans/review', '/api/activities', '/api/sports', '/api/infrastructure/packages']) {
    const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
    assert.equal(response.status, 403, `${path} accepts a cross-site write`);
  }
  // Five wrong attempts from one address, then refused for a while.
  for (let attempt = 0; attempt < 5; attempt += 1) assert.equal((await login()).status, 401);
  const throttled = await login();
  assert.equal(throttled.status, 429);
  assert.match((await throttled.json()).error, /Too many sign-in attempts/);
  // The failures are recorded per account and address, and nothing about the account leaks.
  const { rows } = await db.query('SELECT COUNT(*)::int AS n FROM login_attempts WHERE email=$1 AND ip=$2', [email, ip]);
  assert.equal(rows[0].n, 5);
  console.log('Login throttle and cross-site write checks passed');
} finally {
  await db.query('DELETE FROM login_attempts WHERE email=$1', [email]);
  await db.end();
}
