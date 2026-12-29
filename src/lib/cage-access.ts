import { prisma } from '@/lib/prisma';
import { getAllowedStrainIds } from '@/lib/strain-access';
import { canAccessAllApprovals, accessibleApprovalIds } from '@/lib/compliance-access';

/**
 * ケージを操作（削除・設定変更・マウスの追加）できるか。
 *
 * ケージ自体は系統とも承認書とも直接紐づいていないため、「中にいるマウス」経由で判定する:
 *   1. admin                … 常に可
 *   2. 空のケージ            … 誰でも可（未使用のケージは自由に使ってよい）
 *   3. マウスがいるケージ    … 次の両方を満たすときだけ可
 *        a. 全頭が自分の許可系統（UserStrain）に属する
 *        b. それらのマウスに使用実績があるなら、その承認書すべてにアクセスできる
 *           （担当者未設定の承認書は制限なし扱い。compliance-access.ts 参照）
 *
 * 呼び出し側は必ず先に requireSession() を通すこと。未認証では getAllowedStrainIds() が
 * [] を返すため、マウスのいるケージは必ず false になるが、空ケージは true になってしまう。
 */
export function decideCageUsable(
  occupants: { strainId: number; approvalIds: number[] }[],
  allowedStrainIds: number[] | null,
  accessibleApprovals: Set<number> | null,
): boolean {
  if (allowedStrainIds === null) return true; // admin は無制限
  if (occupants.length === 0) return true; // 空のケージは誰でも使える
  if (occupants.some((o) => !allowedStrainIds.includes(o.strainId))) return false;
  if (accessibleApprovals === null) return true; // 承認書側は admin 扱い
  return occupants.every((o) => o.approvalIds.every((a) => accessibleApprovals.has(a)));
}

export async function canUseCage(cageId: number): Promise<boolean> {
  const allowedStrainIds = await getAllowedStrainIds();
  if (allowedStrainIds === null) return true; // admin は無制限

  const mice = await prisma.mouse.findMany({
    where: { cageId },
    select: {
      strainId: true,
      complianceUsages: { select: { experimentApprovalId: true } },
    },
  });

  if (mice.length === 0) return true; // 空のケージ

  if (mice.some((m) => !allowedStrainIds.includes(m.strainId))) return false;

  const approvalIds = [
    ...new Set(mice.flatMap((m) => m.complianceUsages.map((u) => u.experimentApprovalId))),
  ];
  return canAccessAllApprovals(approvalIds);
  // 判定そのものは decideCageUsable と同じルール。1件だけならこちらのほうが問い合わせが少ない。
}

/**
 * canUseCage を複数ケージぶんまとめて判定する（ケージ一覧用）。
 * admin のときは null を返す（すべて利用可）。クエリ回数はケージ数によらず一定。
 */
export async function usableCageIds(cageIds: number[]): Promise<Set<number> | null> {
  const allowedStrainIds = await getAllowedStrainIds();
  if (allowedStrainIds === null) return null; // admin
  if (cageIds.length === 0) return new Set();

  const mice = await prisma.mouse.findMany({
    where: { cageId: { in: cageIds } },
    select: {
      cageId: true,
      strainId: true,
      complianceUsages: { select: { experimentApprovalId: true } },
    },
  });

  const occupants = new Map<number, { strainIds: number[]; approvalIds: number[] }>();
  for (const m of mice) {
    if (m.cageId == null) continue;
    const entry = occupants.get(m.cageId) ?? { strainIds: [], approvalIds: [] };
    entry.strainIds.push(m.strainId);
    for (const u of m.complianceUsages) entry.approvalIds.push(u.experimentApprovalId);
    occupants.set(m.cageId, entry);
  }

  const allApprovalIds = [
    ...new Set([...occupants.values()].flatMap((e) => e.approvalIds)),
  ];
  const accessible = await accessibleApprovalIds(allApprovalIds);

  const usable = new Set<number>();
  for (const id of cageIds) {
    const entry = occupants.get(id);
    const occupantList = entry
      ? entry.strainIds.map((strainId, i) => ({
          strainId,
          // 承認書は「ケージ単位でまとめて満たすか」を見るので、先頭の1頭に集約して渡す。
          approvalIds: i === 0 ? entry.approvalIds : [],
        }))
      : [];
    if (decideCageUsable(occupantList, allowedStrainIds, accessible)) usable.add(id);
  }
  return usable;
}
