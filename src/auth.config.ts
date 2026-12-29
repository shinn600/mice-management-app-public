import type { NextAuthConfig } from 'next-auth';

export const authConfig: NextAuthConfig = {
  pages: { signIn: '/login' },
  callbacks: {
    authorized({ auth, request: { nextUrl } }) {
      const pathname = nextUrl.pathname;
      const isPublic =
        pathname.startsWith('/login') ||
        pathname.startsWith('/setup') ||
        pathname.startsWith('/api/auth') ||
        pathname === '/api/users';
      if (isPublic) return true;

      // Verify a concrete identity field, not just that `auth` / `auth.user` exists.
      // When the Auth.js configuration errors, @auth/core answers the internal session request
      // with `{ message: "There was a problem with the server configuration..." }` and next-auth
      // passes that parsed body here as `auth`, so an existence-only check fails OPEN and lets
      // every unauthenticated request through (CVE-2026-73421 / GHSA-8fpg-xm3f-6cx3). That body
      // carries no `user`, so the previous `!!auth?.user` already failed closed — this keeps it
      // that way explicitly, so a later refactor to `!!auth` cannot reintroduce the bypass.
      // The session callback below always sets user.id (token.uid, falling back to token.sub).
      const userId = (auth?.user as { id?: unknown } | undefined)?.id;
      const isLoggedIn = (typeof userId === 'string' && userId.length > 0) || typeof userId === 'number';
      return isLoggedIn;
    },
    jwt({ token, user }) {
      if (user) {
        token.role = (user as any).role;
        token.uid = (user as any).id;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        (session.user as any).role = token.role;
        // ユーザーIDをセッションへ伝播する。表示名(User.name)は一意ではないため、
        // 本人確認を伴う書き込み（担当者の自己ON/OFF等）では必ずIDで判定する。
        // token.uid は本変更以降に発行されたトークンのみ持つため、既存セッション用に
        // NextAuthが既定で入れる token.sub（＝ログイン時のユーザーID）へフォールバックする。
        (session.user as any).id = token.uid ?? token.sub;
      }
      return session;
    },
  },
  providers: [],
  // 既定は30日（@auth/core の maxAge = 30 * 24 * 60 * 60）。盗まれたトークンが使える期間が
  // 長すぎるため7日に短縮した。なお「削除・降格の即時反映」はこの値ではなく
  // src/lib/api-auth.ts の毎回のDB照合で担保している（maxAge は二次的な防御）。
  session: { strategy: 'jwt', maxAge: 7 * 24 * 60 * 60 },
  trustHost: true,
};
