import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { passwordSchema } from '@/lib/validators';
import { getCurrentUserId } from '@/lib/strain-access';

// 管理者が0人になると復旧できない（/setup はユーザー数0のときしか動かない）ため、
// 最後の管理者の削除・降格を拒否する。
async function wouldRemoveLastAdmin(targetId: number): Promise<boolean> {
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { role: true } });
  if (target?.role !== 'admin') return false;
  return (await prisma.user.count({ where: { role: 'admin' } })) <= 1;
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session || (session.user as any)?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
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
  const session = await auth();
  if (!session || (session.user as any)?.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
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
  if (name !== undefined) data.name = name;
  if (role) {
    // admin を外す変更で管理者が0人になるのを防ぐ（自分自身の降格も含む）。
    if (role !== 'admin' && (await wouldRemoveLastAdmin(Number(id)))) {
      return NextResponse.json({ error: '最後の管理者から管理者権限を外すことはできません' }, { status: 400 });
    }
    data.role = role;
  }

  const user = await prisma.user.update({
    where: { id: Number(id) },
    data,
    select: { id: true, username: true, name: true, role: true, createdAt: true },
  });
  return NextResponse.json(user);
}
