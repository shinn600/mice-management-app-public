import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';
import { getAllowedStrainIds } from '@/lib/strain-access';
import { requireSession } from '@/lib/api-auth';
import { accessibleApprovalIds } from '@/lib/compliance-access';

export async function GET() {
  const denied = await requireSession();
  if (denied) return denied;

  const allowedIds = await getAllowedStrainIds();
  const strainWhere = allowedIds === null ? {} : { id: { in: allowedIds } };
  const mouseWhere = allowedIds === null ? {} : { strainId: { in: allowedIds } };
  // ダッシュボードには他グループのケージを出さない。自分の許可系統のマウスが入っている
  // ケージと、空のケージ（誰のものでもなく誰でも使える）だけを対象にする。
  const cageWhere = allowedIds === null
    ? {}
    : { OR: [{ mice: { some: { strainId: { in: allowedIds } } } }, { mice: { none: {} } }] };
  // 離乳アラートも、交配ペアの雄の系統でアクセス権を判定する（activePairs と同じ基準）。
  const litterWhere = allowedIds === null
    ? {}
    : { matingPair: { male: { strainId: { in: allowedIds } } } };

  const [
    totalMice,
    aliveMice,
    totalStrains,
    activePairs,
    totalCages,
    recentMice,
    strainCounts,
    approvals,
  ] = await Promise.all([
    prisma.mouse.count({ where: mouseWhere }),
    prisma.mouse.count({ where: { status: 'alive', ...mouseWhere } }),
    prisma.strain.count({ where: strainWhere }),
    prisma.matingPair.count({ where: { isActive: true, male: { ...mouseWhere } } }),
    prisma.cage.count({ where: cageWhere }),
    prisma.mouse.findMany({
      where: mouseWhere,
      take: 5,
      orderBy: { createdAt: 'desc' },
      include: { strain: true },
    }),
    prisma.strain.findMany({
      where: strainWhere,
      include: { _count: { select: { mice: { where: { status: 'alive' } } } } },
    }),
    prisma.experimentApproval.findMany({
      include: { _count: { select: { usages: true } } },
    }),
  ]);

  // 閲覧権限のない承認書のアラートをダッシュボード経由で漏らさないようにする。
  const accessibleApprovals = await accessibleApprovalIds(approvals.map(a => a.id));
  const complianceAlerts = approvals
    .filter(a => accessibleApprovals === null || accessibleApprovals.has(a.id))
    .filter(a => {
      const ratio = a._count.usages / a.allowedCount;
      return ratio >= 0.8;
    })
    .map(a => ({
      id: a.id,
      approvalNumber: a.approvalNumber,
      title: a.title,
      used: a._count.usages,
      allowed: a.allowedCount,
      ratio: a._count.usages / a.allowedCount,
    }));

  // Find cages that are at or over capacity
  const cagesOverCapacity = await prisma.cage.findMany({
    where: cageWhere,
    include: { _count: { select: { mice: true } } },
  });
  const cageAlerts = cagesOverCapacity
    .filter(c => c._count.mice >= c.maxCapacity)
    .map(c => ({ id: c.id, cageCode: c.cageCode, current: c._count.mice, max: c.maxCapacity }));

  // Find litters that need weaning (birthDate + 21 days <= today and weaningDate is null)
  const today = new Date();
  const weaningThreshold = new Date(today);
  weaningThreshold.setDate(weaningThreshold.getDate() - 21);
  const littersNeedWeaning = await prisma.litter.findMany({
    where: {
      weaningDate: null,
      birthDate: { lte: weaningThreshold },
      ...litterWhere,
    },
    include: { matingPair: { include: { male: { include: { strain: true } } } } },
  });

  return NextResponse.json({
    stats: { totalMice, aliveMice, totalStrains, activePairs, totalCages },
    recentMice,
    strainCounts: strainCounts.map(s => ({ name: s.name, color: s.color, count: s._count.mice })),
    complianceAlerts,
    cageAlerts,
    weaningAlerts: littersNeedWeaning,
  });
}
