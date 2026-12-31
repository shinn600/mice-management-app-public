import { prisma } from '@/lib/prisma';
import { apiError } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { experimentApprovalCreateSchema } from '@/lib/validators';
import { requireSession, requireAdmin } from '@/lib/api-auth';
import { accessibleApprovalIds, editableApprovalIds } from '@/lib/compliance-access';

export async function GET() {
  const denied = await requireSession();
  if (denied) return denied;

  const approvals = await prisma.experimentApproval.findMany({
    include: { _count: { select: { usages: true } } },
    orderBy: { createdAt: 'desc' },
  });

  // 担当者を割り当てた承認書は、admin とその担当者にしか見せない。
  // 担当者未設定の承認書は従来どおり全員に見える（compliance-access.ts の既定）。
  const accessible = await accessibleApprovalIds(approvals.map((a) => a.id));
  const visible = accessible === null ? approvals : approvals.filter((a) => accessible.has(a.id));

  // canManage: 使用実績を記録できるか。閲覧できる＝記録もできる。
  // canEdit  : 承認書レコード自体を変更・削除できるか。担当者未設定の承認書は admin のみで、
  //            ここが canManage と一致しない（G1 の修正でボタンの出し分けを分離した）。
  // どちらも画面用で、実際の可否は書き込み時にサーバ側が毎回判定する。
  const editable = await editableApprovalIds(visible.map((a) => a.id));
  return NextResponse.json(
    visible.map((a) => ({ ...a, canManage: true, canEdit: editable === null || editable.has(a.id) })),
  );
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
    return apiError(error);
  }
}
