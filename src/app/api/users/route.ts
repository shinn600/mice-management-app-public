import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { currentUser, isAdmin } from '@/lib/api-auth';
import { apiError, uniqueViolationFields } from '@/lib/api-error';
import { normalizeDisplayName } from '@/lib/validators';
import { passwordSchema } from '@/lib/validators';

/** username / name の一意制約違反を、項目ごとの文言で返す。該当しなければ null。 */
function userConflict(error: unknown): NextResponse | null {
  const fields = uniqueViolationFields(error);
  if (!fields) return null;
  if (fields.includes('name')) {
    return NextResponse.json({ error: 'この表示名はすでに他のユーザーが使っています' }, { status: 409 });
  }
  if (fields.includes('username')) {
    return NextResponse.json({ error: 'このユーザーIDはすでに使われています' }, { status: 409 });
  }
  return NextResponse.json({ error: 'すでに同じ値が登録されています' }, { status: 409 });
}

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
  const body = await req.json();
  const { username, password, name, role } = body;

  // 初回セットアップ（ユーザーゼロ）の場合は認証不要
  const count = await prisma.user.count();
  if (count > 0) {
    if (!(await isAdmin())) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  }

  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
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

  // ロールはボディの値をそのまま通さず、既知の2値だけを受け付ける。権限を与えるのは 'admin'
  // だけなので現状の実害は無いが、未知の文字列が role 列に入ると、以後 `role !== 'admin'` 以外の
  // 書き方をした判定が増えたときに挙動が読めなくなる。入口で正規化しておく。
  const safeRole = role === 'admin' ? 'admin' : 'user';

  const hashed = await bcrypt.hash(password, 12);
  try {
    const user = await prisma.user.create({
      data: {
        username,
        password: hashed,
        name: normalizeDisplayName(name),
        role: count === 0 ? 'admin' : safeRole,
      },
      select: { id: true, username: true, name: true, role: true, createdAt: true },
    });
    return NextResponse.json(user, { status: 201 });
  } catch (error) {
    return userConflict(error) ?? apiError(error);
  }
}
