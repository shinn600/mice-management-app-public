import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';

/**
 * Server-side authentication gate for route handlers.
 *
 * src/proxy.ts (middleware) already redirects unauthenticated requests, but middleware must not
 * be the ONLY gate. Next.js has shipped repeated middleware/proxy bypass advisories
 * (CVE-2026-44574 dynamic route parameter injection, CVE-2026-44575 / CVE-2026-45109
 * segment-prefetch `.rsc` variants, CVE-2026-64642 Turbopack single-locale), and the published
 * workaround for every one of them is the same: enforce authorization in the route/page logic
 * instead of relying solely on middleware. These helpers make that the invariant — every route
 * handler that touches data calls one of them first, so a middleware bypass alone reaches nothing.
 *
 * セッション(JWT)だけを信じず、毎回DBでユーザーの在籍と現在のロールを確認する（N1対策）。
 * JWT戦略ではログイン時の `role` とユーザーIDがトークンに焼き込まれ、既定で30日有効
 * (`@auth/core` の `maxAge = 30 * 24 * 60 * 60`)。DBを見ないと次のことが起きる:
 *   - 削除したアカウントが、手元のトークンが切れるまで使い続けられる（強制ログアウト不能）
 *   - admin から降格したユーザーが、トークンが切れるまで admin のまま
 * 照合は主キー1件の参照なので、SQLite 構成では無視できるコスト。
 * middleware (`proxy.ts`) は Edge 実行で Prisma を使えないため、ここが唯一の正しい置き場所。
 *
 * They verify a concrete identity field rather than the mere existence of the session object.
 * When the Auth.js configuration errors, @auth/core answers the internal session request with
 * `{ message: "There was a problem with the server configuration..." }` (HTTP 500) and next-auth
 * hands that parsed body over as the session, so an existence-only check (`!!session`) would be
 * truthy for every request and fail OPEN (CVE-2026-73421). Requiring `user.id` fails closed.
 */

type SessionUser = { id?: unknown; role?: unknown };

function sessionUser(session: unknown): SessionUser | null {
  const user = (session as { user?: SessionUser } | null | undefined)?.user;
  if (!user || typeof user !== 'object') return null;
  const id = user.id;
  const hasId = (typeof id === 'string' && id.length > 0) || typeof id === 'number';
  return hasId ? user : null;
}

export type CurrentUser = { id: number; role: string };

/**
 * いま呼び出しているユーザーを、DBで裏取りしたうえで返す。
 * セッションにIDが無い／IDが数値でない／そのユーザーがもうDBに居ない場合は null。
 * 返す `role` は**DBの現在値**であって、トークンに焼き込まれた値ではない。
 */
export async function currentUser(): Promise<CurrentUser | null> {
  const user = sessionUser(await auth());
  if (!user) return null;
  const id = Number(user.id);
  if (!Number.isInteger(id)) return null;
  return prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
}

/** DBの現在のロールで admin かどうかを判定する。 */
export async function isAdmin(): Promise<boolean> {
  return (await currentUser())?.role === 'admin';
}

/**
 * Requires any signed-in user. Returns a 401 response to hand straight back, or null to proceed:
 *
 *   const denied = await requireSession();
 *   if (denied) return denied;
 */
export async function requireSession(): Promise<NextResponse | null> {
  if (!(await currentUser())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return null;
}

/**
 * Requires a signed-in user with the admin role. Returns 401 when not signed in and 403 when
 * signed in without the role, or null to proceed.
 */
export async function requireAdmin(): Promise<NextResponse | null> {
  const me = await currentUser();
  if (!me) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (me.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  return null;
}
