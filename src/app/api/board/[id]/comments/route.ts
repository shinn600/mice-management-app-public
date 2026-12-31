import { prisma } from '@/lib/prisma';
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
    const message = error instanceof Error ? error.message : 'Validation error';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
