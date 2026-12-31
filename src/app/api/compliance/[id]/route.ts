import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { getAllowedStrainIds } from '@/lib/strain-access';
import { canEditApproval, canManageApproval } from '@/lib/compliance-access';
import { requireSession } from '@/lib/api-auth';
import { badPathId } from '@/lib/path-params';
import { apiError, uniqueViolationFields } from '@/lib/api-error';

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
  // canManage: 使用実績を記録できるか（担当者未設定＝可）
  // canEdit  : 承認書レコード自体を変更・削除できるか（担当者未設定＝admin のみ）
  // どちらも画面の出し分け用。実際の可否は書き込み時にサーバ側が毎回判定する。
  return NextResponse.json({
    ...approval,
    totalUsages,
    owners: approval.owners.map((o) => o.user),
    canManage,
    canEdit: await canEditApproval(Number(id)),
  });
}

// 承認書そのものの変更・削除は admin とその承認書の担当者のみ。
// 判定に canManageApproval を使っていたため、担当者未設定の承認書を一般ユーザーが
// 編集・削除できた（G1）。承認番号・使用可能頭数は規程上の記録なので、担当者が未設定なら
// admin だけが触れる canEditApproval で判定する。
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  const badId = badPathId(id, 'approval id');
  if (badId) return badId;
  if (!(await canEditApproval(Number(id)))) {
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
  } catch (error) {
    // 以前はあらゆる例外を「この承認番号はすでに存在します」で返していたため、
    // 無関係な失敗まで承認番号の重複に見えていた。重複のときだけそう言う。
    if (uniqueViolationFields(error)?.includes('approvalNumber')) {
      return NextResponse.json({ error: 'この承認番号はすでに存在します' }, { status: 409 });
    }
    return apiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  const badId = badPathId(id, 'approval id');
  if (badId) return badId;
  if (!(await canEditApproval(Number(id)))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // 使用実績が残っている承認書は ComplianceUsage の外部キー(RESTRICT)で消せない。
  // 以前はそのまま Prisma の例外が外に出て 500 になっていた（G2）。マウスやサブ系統の
  // 削除と同じく、件数を添えた 409 で「なぜ消せないか」を伝える。
  const inUse = await prisma.complianceUsage.count({ where: { experimentApprovalId: Number(id) } });
  if (inUse > 0) {
    return NextResponse.json(
      { error: `この承認書には${inUse}件の使用実績が紐づいているため削除できません` },
      { status: 409 },
    );
  }

  try {
    await prisma.experimentApproval.delete({ where: { id: Number(id) } });
  } catch (error) {
    return apiError(error, '承認書を削除できませんでした', 409);
  }
  return NextResponse.json({ success: true });
}
