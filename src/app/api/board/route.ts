import { prisma } from '@/lib/prisma';
import { apiError } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { boardPostCreateSchema } from '@/lib/validators';
import { sendBoardNotification } from '@/lib/mailer';
import { requireSession, currentUser } from '@/lib/api-auth';

export async function GET(request: NextRequest) {
  const denied = await requireSession();
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const category = searchParams.get('category');
  const status = searchParams.get('status');
  const priority = searchParams.get('priority');
  const search = searchParams.get('search');

  const where: Record<string, unknown> = {};
  if (category) where.category = category;
  if (status) where.status = status;
  if (priority) where.priority = priority;
  if (search) {
    where.OR = [
      { title: { contains: search } },
      { body: { contains: search } },
    ];
  }

  const posts = await prisma.boardPost.findMany({
    where,
    include: {
      author: { select: { id: true, name: true, username: true } },
      _count: { select: { comments: true } },
    },
    orderBy: [{ pinned: 'desc' }, { createdAt: 'desc' }],
  });

  return NextResponse.json(posts);
}

export async function POST(request: NextRequest) {
  // セッションの存在だけを見ていたため、削除済みアカウントのトークンでも通っていた（A3）。
  // currentUser() はDBで在籍を確認したうえでIDを返す。表示名で引くと同名ユーザーがいたときに
  // 他人名義の投稿になり得るため、投稿者の特定にもこのIDを使う。
  const me = await currentUser();
  if (!me) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const data = boardPostCreateSchema.parse(body);

    const post = await prisma.boardPost.create({
      data: { ...data, authorId: me.id },
      include: {
        author: { select: { id: true, name: true, username: true } },
        _count: { select: { comments: true } },
      },
    });

    await sendBoardNotification({
      type: 'post',
      postId: post.id,
      title: post.title,
      category: post.category,
      body: post.body,
      authorName: post.author.name ?? post.author.username,
    });

    return NextResponse.json(post, { status: 201 });
  } catch (error: unknown) {
    // 以前は error.message をそのまま返していた（N5 で他ルートを apiError に寄せた際の
    // 取りこぼし）。この try には Prisma 呼び出しも入っているため、DB例外が起きると
    // サーバーの絶対パスやクエリ断片まで利用者に見えた。zod の検証エラーだけを見せ、
    // それ以外は固定文言にしてサーバーログへ送る（G3）。
    return apiError(error);
  }
}
