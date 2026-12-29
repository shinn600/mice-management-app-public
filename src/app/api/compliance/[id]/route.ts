import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { getAllowedStrainIds } from '@/lib/strain-access';
import { canManageApproval } from '@/lib/compliance-access';
import { requireSession, requireAdmin } from '@/lib/api-auth';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  const approval = await prisma.experimentApproval.findUnique({
    where: { id: Number(id) },
    include: {
      usages: { include: { mouse: { include: { strain: true } } } },
      owners: { include: { user: { select: { id: true, name: true, username: true } } } },
    },
  });
  if (!approval) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const totalUsages = approval.usages.length;

  const allowed = await getAllowedStrainIds();
  if (allowed !== null) {
    approval.usages = approval.usages.filter(u => allowed.includes(u.mouse.strainId));
  }

  // canManage は画面の出し分け用。実際の可否はサーバ側で毎回判定しており、
  // この値を信用して認可しているわけではない。
  return NextResponse.json({
    ...approval,
    totalUsages,
    owners: approval.owners.map((o) => o.user),
    canManage: await canManageApproval(Number(id)),
  });
}

// 承認書そのものの変更・削除は admin とその承認書の担当者のみ（compliance-access.ts 参照）。
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  if (!(await canManageApproval(Number(id)))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = await request.json();
  const approval = await prisma.experimentApproval.update({
    where: { id: Number(id) },
    data: {
      ...body,
      startDate: body.startDate ? new Date(body.startDate) : null,
      endDate: body.endDate ? new Date(body.endDate) : null,
    },
  });
  return NextResponse.json(approval);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  if (!(await canManageApproval(Number(id)))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  await prisma.experimentApproval.delete({ where: { id: Number(id) } });
  return NextResponse.json({ success: true });
}
