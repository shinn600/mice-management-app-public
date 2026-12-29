import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { authConfig } from './auth.config';

// 存在しないユーザー名を与えられたときにも bcrypt の検証コストを必ず支払うためのダミーハッシュ。
// これが無いと authorize() は「ユーザー不在 → 即 null（数ms）」「ユーザー実在・パスワード誤り →
// bcrypt.compare を実行（cost 12 で約280ms）」と応答時間が桁違いになり、応答メッセージが同一でも
// 時間差だけで有効なユーザー名を列挙できてしまう（ユーザー名列挙のタイミングオラクル）。
// 列挙されると「よくあるパスワード1個 × 全ユーザー名」のリバースブルートフォースが可能になり、
// これは各アカウントの試行回数が1回ずつにしかならないため、アカウントロックでは防げない。
// cost は User.password の保存時（bcrypt.hash(..., 12)）と必ず揃えること。揃っていないと
// 計算時間が変わり、時間差が復活する。プロセス起動時に一度だけ計算する。
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('no-such-account-placeholder', 12);

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: {
        username: { label: 'Username', type: 'text' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.username || !credentials?.password) return null;
        const user = await prisma.user.findUnique({
          where: { username: String(credentials.username) },
        });
        // ユーザーの有無にかかわらず必ず compare を実行する（上の DUMMY_PASSWORD_HASH 参照）。
        // user が null でも先に return せず、同じ計算を通してから最後にまとめて判定する。
        const ok = await bcrypt.compare(
          String(credentials.password),
          user?.password ?? DUMMY_PASSWORD_HASH,
        );
        if (!user || !ok) return null;
        return { id: String(user.id), name: user.name ?? user.username, role: user.role };
      },
    }),
  ],
});
