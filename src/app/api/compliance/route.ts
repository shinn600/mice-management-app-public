import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { experimentApprovalCreateSchema } from '@/lib/validators';
import { requireSession, requireAdmin } from '@/lib/api-auth';

export async function GET() {
  const denied = await requireSession();
  if (denied) return denied;

  const approvals = await prisma.experimentApproval.findMany({
    include: { _count: { select: { usages: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return NextResponse.json(approvals);
}

// 動物実験計画書（承認番号・使用可能頭数・期間）は規程上の記録であり、書き換えや削除は
// 管理者に限定する。使用実績の記録（POST /api/compliance/[id]/usages）は日常業務なので
// 従来どおり全ログインユーザーが行える（そちらは canAccessMouse で系統アクセス制御済み）。
export async function POST(request: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  try {
    const body = await request.json();
    const data = experimentApprovalCreateSchema.parse(body);
    const approval = await prisma.experimentApproval.create({
      data: {
        ...data,
        startDate: data.startDate ? new Date(data.startDate) : null,
        endDate: data.endDate ? new Date(data.endDate) : null,
      },
    });
    return NextResponse.json(approval, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Validation error' }, { status: 400 });
  }
}
