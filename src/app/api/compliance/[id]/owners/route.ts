import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireSession, requireAdmin } from '@/lib/api-auth';
import { canManageApproval } from '@/lib/compliance-access';
import { badPathId } from '@/lib/path-params';

// 動物実験計画書の担当者。StrainOwner の「自分でON/OFFできる」方式とは異なり、割り当ては
// admin のみ（PUT）。担当者になれば承認書の変更・削除と使用実績の記録ができるようになるため、
// 自己申告で権限を得られてしまってはアクセス制御の意味がなくなる。
async function ownerList(experimentApprovalId: number) {
  const owners = await prisma.complianceOwner.findMany({
    where: { experimentApprovalId },
    include: { user: { select: { id: true, name: true, username: true } } },
  });
  return owners.map((o) => o.user);
}

// 担当者一覧は、その承認書を閲覧できる相手にだけ返す。
// 以前はログイン済みでありさえすれば誰でも読めた（J1）。本体の GET /api/compliance/[id] は
// canManageApproval で 403 を返すのに、兄弟のこちらが素通しだったため、見られないはずの
// 承認書について「誰が担当か」と、その人の**ログインID(username)**まで取れた。IDを順に
// 叩けば全件列挙できる。GET /api/users を admin 限定にしているのは、ユーザー名の一覧を
// リバースブルートフォースの標的リストに使わせないためで、その制限を迂回させていた。
// 判定は本体の GET と同じ canManageApproval（担当者未設定＝閲覧可）に合わせる。
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  const badId = badPathId(id, 'approval id');
  if (badId) return badId;
  const approvalId = Number(id);
  if (!(await canManageApproval(approvalId))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  return NextResponse.json(await ownerList(approvalId));
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await params;
  const approvalId = Number(id);
  if (!Number.isInteger(approvalId)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  }

  const body = await req.json();
  const userIds: unknown = body?.userIds;
  if (!Array.isArray(userIds) || userIds.some((u) => !Number.isInteger(u))) {
    return NextResponse.json({ error: 'userIds must be an array of integers' }, { status: 400 });
  }

  await prisma.$transaction([
    prisma.complianceOwner.deleteMany({ where: { experimentApprovalId: approvalId } }),
    ...userIds.map((userId: number) =>
      prisma.complianceOwner.create({ data: { experimentApprovalId: approvalId, userId } }),
    ),
  ]);

  return NextResponse.json(await ownerList(approvalId));
}
