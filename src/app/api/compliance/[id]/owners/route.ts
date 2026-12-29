import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireSession, requireAdmin } from '@/lib/api-auth';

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

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  const approvalId = Number(id);
  if (!Number.isInteger(approvalId)) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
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
