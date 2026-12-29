import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { passwordSchema } from '@/lib/validators';
import { getCurrentUserId } from '@/lib/strain-access';
import { requireAdmin } from '@/lib/api-auth';
import { apiError, uniqueViolationFields } from '@/lib/api-error';
import { normalizeDisplayName } from '@/lib/validators';

// 管理者が0人になると復旧できない（/setup はユーザー数0のときしか動かない）ため、
// 最後の管理者の削除・降格を拒否する。
async function wouldRemoveLastAdmin(targetId: number): Promise<boolean> {
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { role: true } });
  if (target?.role !== 'admin') return false;
  return (await prisma.user.count({ where: { role: 'admin' } })) <= 1;
}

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

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const targetId = Number(id);

  // 自分自身は削除不可。
  // 以前はセッションの name を username として検索していたが、src/auth.ts がセッションの
  // name に `user.name ?? user.username` を入れるため、表示名を設定している管理者では
  // 検索が外れて me が null になり、自分自身を削除できてしまっていた。IDで比較する。
  const myId = await getCurrentUserId();
  if (myId !== null && myId === targetId) {
    return NextResponse.json({ error: 'Cannot delete yourself' }, { status: 400 });
  }

  if (await wouldRemoveLastAdmin(targetId)) {
    return NextResponse.json({ error: '最後の管理者は削除できません' }, { status: 400 });
  }

  try {
    await prisma.user.delete({ where: { id: targetId } });
  } catch {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const body = await req.json();
  const { password, name, role } = body;

  const data: Record<string, string> = {};
  if (password) {
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
    }
    data.password = await bcrypt.hash(password, 12);
  }
  // User.name は一意制約付き。空白のみ・空文字は「未設定」として null にそろえる。
  if (name !== undefined) data.name = normalizeDisplayName(name) as unknown as string;
  if (role) {
    // admin を外す変更で管理者が0人になるのを防ぐ（自分自身の降格も含む）。
    if (role !== 'admin' && (await wouldRemoveLastAdmin(Number(id)))) {
      return NextResponse.json({ error: '最後の管理者から管理者権限を外すことはできません' }, { status: 400 });
    }
    data.role = role;
  }

  try {
    const user = await prisma.user.update({
      where: { id: Number(id) },
      data,
      select: { id: true, username: true, name: true, role: true, createdAt: true },
    });
    return NextResponse.json(user);
  } catch (error) {
    return userConflict(error) ?? apiError(error);
  }
}
