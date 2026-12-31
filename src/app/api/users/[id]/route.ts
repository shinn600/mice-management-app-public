import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { passwordSchema } from '@/lib/validators';
import { getCurrentUserId } from '@/lib/strain-access';
import { requireAdmin } from '@/lib/api-auth';
import { apiError, uniqueViolationFields } from '@/lib/api-error';
import { normalizeDisplayName } from '@/lib/validators';
import { badPathId } from '@/lib/path-params';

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

/**
 * 削除を妨げる「残存データ」の内訳を返す。無ければ null。
 *
 * User を参照する外部キーのうち、UserStrain / StrainOwner / ComplianceOwner は ON DELETE CASCADE
 * なので一緒に消える。一方 BoardPost.authorId と BoardComment.authorId は **ON DELETE RESTRICT**
 * で、投稿履歴のあるユーザーを消そうとすると外部キー違反になる。
 * （掲示板は「誰が書いたか」が残らないと記録として成り立たないため、この設計は意図どおり。）
 */
async function blockingBoardContent(userId: number): Promise<string | null> {
  const [posts, comments] = await Promise.all([
    prisma.boardPost.count({ where: { authorId: userId } }),
    prisma.boardComment.count({ where: { authorId: userId } }),
  ]);
  if (posts === 0 && comments === 0) return null;
  const parts: string[] = [];
  if (posts > 0) parts.push(`投稿${posts}件`);
  if (comments > 0) parts.push(`コメント${comments}件`);
  return parts.join('・');
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const badId = badPathId(id, 'user id');
  if (badId) return badId;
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

  // 掲示板に投稿履歴があると外部キー(RESTRICT)で削除できない。以前は例外をまとめて握り潰し
  // 「User not found」404 を返していたため、管理者には「そんなユーザーは居ない」と誤って
  // 伝わり、消えていないことに気づけなかった（A4）。理由と代替手段を明示して 409 を返す。
  const blocking = await blockingBoardContent(targetId);
  if (blocking) {
    return NextResponse.json(
      {
        error: `このユーザーには掲示板の${blocking}が残っているため、削除できません。`
          + '投稿の記録を残したまま利用を停止するには、パスワードを変更したうえで一般ユーザーに降格してください。',
      },
      { status: 409 },
    );
  }

  try {
    await prisma.user.delete({ where: { id: targetId } });
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    // P2025: 対象が存在しない。P2003: 上の事前チェックで拾えなかった参照が残っている。
    if (code === 'P2025') return NextResponse.json({ error: 'User not found' }, { status: 404 });
    if (code === 'P2003') {
      return NextResponse.json(
        { error: 'このユーザーに紐づくデータが残っているため、削除できません。' },
        { status: 409 },
      );
    }
    return apiError(error, 'ユーザーを削除できませんでした', 500);
  }
  return NextResponse.json({ ok: true });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const badId = badPathId(id, 'user id');
  if (badId) return badId;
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
    // ロールは既知の2値だけに正規化する。POST /api/users には同じ正規化（safeRole）を
    // 入れていたのにこちらが残っており、`{"role":"superadmin"}` のような未知の文字列を
    // そのまま保存できた（E3）。権限が増えるわけではないが、role 列に未知の値が入ると
    // 以後 `role !== 'admin'` 以外の書き方をした判定が増えたときに挙動が読めなくなる。
    const safeRole = role === 'admin' ? 'admin' : 'user';
    // admin を外す変更で管理者が0人になるのを防ぐ（自分自身の降格も含む）。
    if (safeRole !== 'admin' && (await wouldRemoveLastAdmin(Number(id)))) {
      return NextResponse.json({ error: '最後の管理者から管理者権限を外すことはできません' }, { status: 400 });
    }
    data.role = safeRole;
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
