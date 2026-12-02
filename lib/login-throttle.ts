import type { getPostgres } from './postgres';

/** Failed sign-ins allowed within the window before further attempts are refused (security audit, 1 December 2026). */
export const loginLimits = { windowMinutes: 15, accountAndAddress: 5, address: 30, account: 20 } as const;
export const loginThrottledMessage = `Too many sign-in attempts. Wait ${loginLimits.windowMinutes} minutes and try again, or use Forgot password`;

type Db = Pick<ReturnType<typeof getPostgres>, 'query'>;

/** True when this account, this address, or the pair has had too many failed sign-ins within the window. */
export async function loginThrottled(db: Db, email: string, ip: string): Promise<boolean> {
  const { rows } = await db.query<{ pair: number; address: number; account: number }>(
    `SELECT COUNT(*) FILTER (WHERE email=$1 AND ip=$2)::int AS pair,
            COUNT(*) FILTER (WHERE $2 <> '' AND ip=$2)::int AS address,
            COUNT(*) FILTER (WHERE email=$1)::int AS account
       FROM login_attempts WHERE created_at > NOW() - make_interval(mins => $3) AND (email=$1 OR ip=$2)`,
    [email, ip, loginLimits.windowMinutes]);
  const counts = rows[0];
  return counts.pair >= loginLimits.accountAndAddress || counts.address >= loginLimits.address || counts.account >= loginLimits.account;
}

export async function recordLoginFailure(db: Db, email: string, ip: string): Promise<void> {
  await db.query('INSERT INTO login_attempts(email, ip) VALUES($1, $2)', [email.slice(0, 254), ip]);
  await db.query("DELETE FROM login_attempts WHERE created_at < NOW() - INTERVAL '1 day'");
}

export async function clearLoginFailures(db: Db, email: string): Promise<void> {
  await db.query('DELETE FROM login_attempts WHERE email=$1', [email]);
}
