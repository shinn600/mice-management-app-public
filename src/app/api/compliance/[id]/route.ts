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

  // 担当者を割り当てた承認書は、担当者と admin 以外には中身を見せない。
  const canManage = await canManageApproval(Number(id));
  if (!canManage) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  // canManage は画面の出し分け用。実際の可否はサーバ側で毎回判定しており、
  // この値を信用して認可しているわけではない。
  return NextResponse.json({
    ...approval,
    totalUsages,
    owners: approval.owners.map((o) => o.user),
    canManage,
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
  // body をそのまま data に展開すると、id やリレーションなど意図しない項目まで
  // 更新できてしまうため、変更を許す項目だけを明示的に拾う。
  const data: Record<string, unknown> = {};
  if (typeof body.approvalNumber === 'string') data.approvalNumber = body.approvalNumber;
  if (typeof body.title === 'string') data.title = body.title;
  if (body.allowedCount !== undefined) {
    const n = Number(body.allowedCount);
    if (!Number.isInteger(n) || n < 1) {
      return NextResponse.json({ error: '使用可能頭数は1以上の整数で指定してください' }, { status: 400 });
    }
    data.allowedCount = n;
  }
  if ('startDate' in body) data.startDate = body.startDate ? new Date(body.startDate) : null;
  if ('endDate' in body) data.endDate = body.endDate ? new Date(body.endDate) : null;
  if ('note' in body) data.note = body.note || null;

  try {
    const approval = await prisma.experimentApproval.update({ where: { id: Number(id) }, data });
    return NextResponse.json(approval);
  } catch {
    return NextResponse.json({ error: 'この承認番号はすでに存在します' }, { status: 409 });
  }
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
