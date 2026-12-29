import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { getCurrentUserId } from '@/lib/strain-access';

/**
 * 動物実験計画書（ExperimentApproval）のアクセス制御。
 *
 * ルール:
 *   - admin                      … 常に操作できる
 *   - 担当者が1人も割り当てられていない承認書 … 制限なし（全ログインユーザーが操作できる）
 *   - 担当者が1人以上いる承認書   … admin とその担当者だけが操作できる
 *
 * 「担当者未設定＝制限なし」は意図的な既定値。導入時に既存の承認書がすべて admin 専用に
 * なってしまうと、使用実績の記録という日常業務が止まるため。承認書ごとに担当者を1人でも
 * 割り当てた時点で、その承認書だけが担当者限定に切り替わる。
 * 逆に「未設定＝admin のみ」に倒したい場合は、下の2か所の `list.length === 0` の分岐を
 * false に変えるだけでよい（prisma/schema.prisma の ComplianceOwner のコメントも参照）。
 */

/**
 * 承認書1件にアクセスできるかの判定そのもの（DBもセッションも触らない純粋関数）。
 * ownerIds はその承認書の担当者のユーザーID、userId は判定したいユーザー。
 * 担当者が空＝制限なし。テストしやすいよう、ここだけ切り出してある。
 */
export function decideApprovalAccessible(ownerIds: number[], userId: number | null): boolean {
  if (ownerIds.length === 0) return true; // 担当者未設定 = 制限なし
  return userId !== null && ownerIds.includes(userId);
}

async function isAdmin(): Promise<boolean> {
  const session = await auth();
  return (session?.user as { role?: unknown } | undefined)?.role === 'admin';
}

/**
 * 渡したすべての承認書を操作できるならtrue。空配列は「対象なし」とみなしてtrue。
 * ケージ判定（canUseCage）から、ケージ内マウスに紐づく承認書をまとめて検査するのに使う。
 */
export async function canAccessAllApprovals(approvalIds: number[]): Promise<boolean> {
  if (approvalIds.length === 0) return true;
  const accessible = await accessibleApprovalIds(approvalIds);
  if (accessible === null) return true; // admin
  return approvalIds.every((id) => accessible.has(id));
}

/**
 * 渡した承認書のうち操作できるものの集合を1往復で求める。admin は null（＝全件可）。
 * ケージ一覧のように多数の承認書をまとめて判定する箇所で N+1 を避けるために使う。
 */
export async function accessibleApprovalIds(approvalIds: number[]): Promise<Set<number> | null> {
  if (await isAdmin()) return null;
  if (approvalIds.length === 0) return new Set();

  const userId = await getCurrentUserId();
  const owners = await prisma.complianceOwner.findMany({
    where: { experimentApprovalId: { in: approvalIds } },
    select: { experimentApprovalId: true, userId: true },
  });

  const ownersByApproval = new Map<number, number[]>();
  for (const o of owners) {
    const list = ownersByApproval.get(o.experimentApprovalId) ?? [];
    list.push(o.userId);
    ownersByApproval.set(o.experimentApprovalId, list);
  }

  const out = new Set<number>();
  for (const id of approvalIds) {
    if (decideApprovalAccessible(ownersByApproval.get(id) ?? [], userId)) out.add(id);
  }
  return out;
}

/** 承認書1件を操作（変更・削除・使用実績の記録）できるか。 */
export async function canManageApproval(approvalId: number): Promise<boolean> {
  return canAccessAllApprovals([approvalId]);
}
