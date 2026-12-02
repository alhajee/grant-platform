import { compareSync, hashSync } from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { createLocalSession, sessionCookieName, sessionCookieOptions, sessionIdleSeconds } from "@/lib/local-session";
import { clearLoginFailures, loginThrottled, loginThrottledMessage, recordLoginFailure } from "@/lib/login-throttle";
import { getPostgres } from "@/lib/postgres";
import { crossOriginResponse, isSameRequestOrigin } from "@/lib/request-origin";
import { isUbec } from '@/lib/ubec';

// Compared against when the email has no account, so an unknown address takes as long as a wrong password.
const unknownUserHash = hashSync(crypto.randomUUID(), 10);

export async function POST(request: NextRequest) {
  if (!isSameRequestOrigin(request)) return crossOriginResponse();
  try {
    const input = await request.json().catch(() => null) as { email?: unknown; password?: unknown } | null;
    const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase().slice(0, 254) : '';
    const password = typeof input?.password === 'string' ? input.password.slice(0, 256) : '';
    if (!email || !password) return NextResponse.json({ error: "Enter your email address and password" }, { status: 400 });
    const db = getPostgres(), ip = clientIp(request);
    if (await loginThrottled(db, email, ip)) {
      return NextResponse.json({ error: loginThrottledMessage }, { status: 429, headers: { 'Retry-After': '900' } });
    }
    const { rows } = await db.query<{ id:number; full_name: string; role: string; password_hash: string; session_version: number }>(
      'SELECT id, full_name, role, password_hash, session_version FROM users WHERE email = $1 AND active', [email],
    );
    const user = rows[0];
    const matches = compareSync(password, user?.password_hash ?? unknownUserHash);
    if (!user || !matches) {
      await recordLoginFailure(db, email, ip);
      return NextResponse.json({ error: "The email address or password is incorrect" }, { status: 401 });
    }
    await clearLoginFailures(db, email);
    const adminSessionId=user.role==='Super Admin'?crypto.randomUUID():undefined;
    // One device per account (UBEC115): this sign-in becomes the only accepted one; other devices are signed out.
    const sessionId=crypto.randomUUID();
    await db.query('UPDATE users SET current_session_id=$1 WHERE id=$2',[sessionId,user.id]);
    if(adminSessionId)await db.query("INSERT INTO sessions(token,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '12 hours')",[adminSessionId,user.id]);
    const token = await createLocalSession({ name: user.full_name, role: user.role, email, sessionVersion: user.session_version, adminSessionId, sessionId });
    const response = NextResponse.json({ user: { name: user.full_name, role: user.role }, destination: user.role==='Super Admin'?'/admin':isUbec(user.role) ? '/ubec' : '/dashboard' });
    response.cookies.set(sessionCookieName, token, sessionCookieOptions(sessionIdleSeconds));
    response.cookies.delete('ubec_impersonation');
    return response;
  } catch (cause) {
    console.error("Login failed", cause);
    return NextResponse.json({ error: "The local database is unavailable" }, { status: 503 });
  }
}
