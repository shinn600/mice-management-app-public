import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { getAllowedStrainIds } from '@/lib/strain-access';
import { requireSession } from '@/lib/api-auth';
import { canUseCage } from '@/lib/cage-access';
import { accessibleApprovalIds } from '@/lib/compliance-access';
import { cageUpdateSchema } from '@/lib/validators';
import { apiError } from '@/lib/api-error';
import { badPathId } from '@/lib/path-params';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;

  const badId = badPathId(id, 'cage id');

  if (badId) return badId;
  const cage = await prisma.cage.findUnique({
    where: { id: Number(id) },
    include: { rack: true, mice: { include: { strain: true } } },
  });
  if (!cage) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const allowed = await getAllowedStrainIds();
  if (allowed !== null) {
    cage.mice = cage.mice.filter(m => allowed.includes(m.strainId));
  }

  // このケージに紐づく動物実験計画書。ケージ自体は承認書と直接紐づいていないので、
  // 収容中のマウスの使用実績からたどる。表示対象のマウスを系統で絞ったあとではなく、
  // ケージにいる全頭から集める（ケージを操作できるかの判定と同じ母集団にするため）。
  const usages = await prisma.complianceUsage.findMany({
    where: { mouse: { cageId: Number(id) } },
    select: {
      experimentApproval: { select: { id: true, approvalNumber: true, title: true } },
    },
  });
  const byId = new Map(usages.map(u => [u.experimentApproval.id, u.experimentApproval]));
  const accessible = await accessibleApprovalIds([...byId.keys()]);
  const approvals = [...byId.values()].filter(a => accessible === null || accessible.has(a.id));
  // 閲覧権限のないものは件数だけ返す。中身は見せないが、「なぜこのケージを操作できないのか」
  // がユーザーに分かるようにするため、存在することは示す。
  const hiddenApprovalCount = byId.size - approvals.length;

  return NextResponse.json({ ...cage, approvals, hiddenApprovalCount });
}

// ケージの設定変更・削除は、そのケージを使ってよいユーザーだけに許可する。
// 空のケージは誰でも可、マウスがいる場合は全頭が自分の許可系統で、かつそれらのマウスに
// 紐づく承認書すべてにアクセスできることが条件（src/lib/cage-access.ts 参照）。
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;

  const badId = badPathId(id, 'cage id');

  if (badId) return badId;
  if (!(await canUseCage(Number(id)))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  try {
    // ボディをそのまま data に渡さない。canUseCage() はこのケージを操作してよいかしか見ないため、
    // mice: { connect: ... } のようなネスト書き込みを許すと、アクセス権のないマウスを
    // このケージへ引き込めてしまう（系統・承認書のアクセス制御を迂回する）。
    const data = cageUpdateSchema.parse(await request.json());
    const cage = await prisma.cage.update({ where: { id: Number(id) }, data });
    return NextResponse.json(cage);
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;

  const badId = badPathId(id, 'cage id');

  if (badId) return badId;
  if (!(await canUseCage(Number(id)))) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  await prisma.cage.delete({ where: { id: Number(id) } });
  return NextResponse.json({ success: true });
}
