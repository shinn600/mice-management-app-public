import { prisma } from '@/lib/prisma';
import { apiError } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { boardPostUpdateSchema } from '@/lib/validators';
import { requireSession, currentUser } from '@/lib/api-auth';
import { badPathId } from '@/lib/path-params';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;

  const badId = badPathId(id, 'post id');

  if (badId) return badId;
  const post = await prisma.boardPost.findUnique({
    where: { id: Number(id) },
    include: {
      author: { select: { id: true, name: true, username: true } },
      comments: {
        include: { author: { select: { id: true, name: true, username: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  if (!post) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(post);
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // status / pinned は投稿者以外も変更できる仕様なので、セッションの存在しか見ていないと
  // 削除済みアカウントのトークンで任意の投稿を操作できてしまっていた（A3）。
  // currentUser() はDBで在籍を確認する。本人判定も表示名ではなくこのIDで行う（同名ユーザー対策）。
  const me = await currentUser();
  if (!me) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;

  const badId = badPathId(id, 'post id');

  if (badId) return badId;
  // 本人確認に使うのは authorId だけ。`include: { author: true }` だと User 行が丸ごと
  // ——bcrypt ハッシュを含めて——メモリ上のオブジェクトに乗る。この post を返す改修を
  // 入れた瞬間に漏れる形なので、必要な列だけに絞っておく。
  const post = await prisma.boardPost.findUnique({
    where: { id: Number(id) },
    select: { authorId: true },
  });
  if (!post) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Only author can edit title/body/category/priority. Status and pinned can be changed by anyone.
  // request.json() と parse() が素通しだったため、壊れた本文を送ると例外がそのまま外へ出て
  // 500 になっていた。兄弟ルートと同じく apiError に寄せる（G3 と同種）。
  try {
    const body = await request.json();
    const data = boardPostUpdateSchema.parse(body);

    if ((data.title || data.body || data.category || data.priority !== undefined) && me.id !== post.authorId) {
      return NextResponse.json({ error: 'Only the author can edit this post' }, { status: 403 });
    }

    const updated = await prisma.boardPost.update({
      where: { id: Number(id) },
      data,
      include: {
        author: { select: { id: true, name: true, username: true } },
        _count: { select: { comments: true } },
      },
    });

    return NextResponse.json(updated);
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // DBで在籍を確認したうえでIDを得る（A3）。
  const me = await currentUser();
  if (!me) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;

  const badId = badPathId(id, 'post id');

  if (badId) return badId;
  // 本人確認に使うのは authorId だけ。`include: { author: true }` だと User 行が丸ごと
  // ——bcrypt ハッシュを含めて——メモリ上のオブジェクトに乗る。この post を返す改修を
  // 入れた瞬間に漏れる形なので、必要な列だけに絞っておく。
  const post = await prisma.boardPost.findUnique({
    where: { id: Number(id) },
    select: { authorId: true },
  });
  if (!post) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // 他人の投稿を消せてしまわないよう、表示名ではなくIDで本人確認する。
  if (me.id !== post.authorId) {
    return NextResponse.json({ error: 'Only the author can delete this post' }, { status: 403 });
  }

  await prisma.boardPost.delete({ where: { id: Number(id) } });
  return NextResponse.json({ success: true });
}
