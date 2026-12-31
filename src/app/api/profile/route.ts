import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUserId } from '@/lib/strain-access';
import { requireSession } from '@/lib/api-auth';

// Self-service profile endpoint — operates on the caller's own account only (no admin gate),
// unlike /api/users/[id] which is admin-managed. Currently just the email address used for
// due-date reminder notifications (see src/lib/due-date-reminders.ts).

// 呼び出し元の本人を特定する。表示名 User.name には一意制約がないため、表示名での
// findFirst は同名ユーザーがいると別人を返し得る（＝他人のメールアドレスを書き換えられる）。
// getCurrentUserId() はセッションのIDを優先し、ID が無い古いセッションでは名前で引いた
// 結果が1件のときだけ採用する（複数一致なら null を返す fail-closed）。
async function getCurrentUser() {
  const userId = await getCurrentUserId();
  if (userId === null) return null;
  // 必要な列だけに絞る。select を省くと password（bcrypt ハッシュ）まで取ってきてしまい、
  // この戻り値をそのまま返す改修を入れた瞬間に漏れる。
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, name: true, email: true },
  });
}

export async function GET() {
  const denied = await requireSession();
  if (denied) return denied;

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  return NextResponse.json({ id: user.id, username: user.username, name: user.name, email: user.email });
}

export async function PUT(request: NextRequest) {
  const denied = await requireSession();
  if (denied) return denied;

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  const body = await request.json();
  if (typeof body.email !== 'string') {
    return NextResponse.json({ error: 'email is required' }, { status: 400 });
  }
  const email = body.email.trim();
  if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'メールアドレスの形式が正しくありません' }, { status: 400 });
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { email: email === '' ? null : email },
  });
  return NextResponse.json({ id: updated.id, username: updated.username, name: updated.name, email: updated.email });
}
