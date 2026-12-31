import { prisma } from '@/lib/prisma';
import { apiError } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { boardCommentCreateSchema } from '@/lib/validators';
import { sendBoardNotification } from '@/lib/mailer';
import { getCurrentUserId } from '@/lib/strain-access';
import { requireSession } from '@/lib/api-auth';
import { badPathId } from '@/lib/path-params';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;

  const badId = badPathId(id, 'post id');

  if (badId) return badId;
  const postId = Number(id);

  const post = await prisma.boardPost.findUnique({ where: { id: postId } });
  if (!post) return NextResponse.json({ error: 'Post not found' }, { status: 404 });

  // 他人名義のコメントにならないよう、表示名ではなくIDで特定する。
  const userId = await getCurrentUserId();
  if (userId === null) return NextResponse.json({ error: 'User not found' }, { status: 400 });

  try {
    const body = await request.json();
    const data = boardCommentCreateSchema.parse(body);

    const comment = await prisma.boardComment.create({
      data: {
        postId,
        body: data.body,
        authorId: userId,
        statusChange: data.statusChange ?? null,
      },
      include: { author: { select: { id: true, name: true, username: true } } },
    });

    // Update post status if statusChange provided
    if (data.statusChange) {
      await prisma.boardPost.update({
        where: { id: postId },
        data: { status: data.statusChange },
      });
    }

    await sendBoardNotification({
      type: 'comment',
      postId,
      title: post.title,
      body: comment.body,
      authorName: comment.author.name ?? comment.author.username,
    });

    return NextResponse.json(comment, { status: 201 });
  } catch (error: unknown) {
    // 以前は error.message をそのまま返していた（N5 で他ルートを apiError に寄せた際の
    // 取りこぼし）。この try には Prisma 呼び出しも入っているため、DB例外が起きると
    // サーバーの絶対パスやクエリ断片まで利用者に見えた。zod の検証エラーだけを見せ、
    // それ以外は固定文言にしてサーバーログへ送る（G3）。
    return apiError(error);
  }
}
