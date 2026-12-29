import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { currentUser, isAdmin } from '@/lib/api-auth';
import { passwordSchema } from '@/lib/validators';

export async function GET() {
  const session = await auth();

  // 未認証の場合はユーザー数のみ返す（初回セットアップチェック用／/setup が参照する）
  if (!session) {
    const count = await prisma.user.count();
    return NextResponse.json({ count });
  }

  // 認証済みでも、全アカウントの一覧を返すのは admin のみ。一般ユーザーに全ユーザー名とロールを
  // 渡すと、管理者アカウントを名指しした総当たり（リバースブルートフォース）の標的リストに
  // そのまま使えてしまう。呼び出し元（/settings・/strains）はいずれも UI 側で admin のときしか
  // 叩かないため、この制限で既存の画面が壊れることはない。
  // ロールはトークンの値ではなくDBの現在値で判定する（降格を即時反映。N1対策）
  const me = await currentUser();
  if (me?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const users = await prisma.user.findMany({
    select: { id: true, username: true, name: true, role: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  return NextResponse.json(users);
}

export async function POST(req: NextRequest) {
  const session = await auth();

  const body = await req.json();
  const { username, password, name, role } = body;

  // 初回セットアップ（ユーザーゼロ）の場合は認証不要
  const count = await prisma.user.count();
  if (count > 0) {
    if (!(await isAdmin())) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  }

  if (!username || !password) {
    return NextResponse.json({ error: 'username and password are required' }, { status: 400 });
  }

  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }
  // ユーザーIDと同一のパスワードは、ユーザー名さえ分かれば1回目の試行で当たるため拒否する。
  if (String(password).toLowerCase() === String(username).toLowerCase()) {
    return NextResponse.json({ error: 'パスワードにユーザーIDと同じ文字列は使用できません' }, { status: 400 });
  }

  const hashed = await bcrypt.hash(password, 12);
  const user = await prisma.user.create({
    data: {
      username,
      password: hashed,
      name: name || null,
      role: count === 0 ? 'admin' : (role || 'user'),
    },
    select: { id: true, username: true, name: true, role: true, createdAt: true },
  });
  return NextResponse.json(user, { status: 201 });
}
