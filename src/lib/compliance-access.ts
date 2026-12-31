import { prisma } from '@/lib/prisma';
import { isAdmin } from '@/lib/api-auth';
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
 *
 * ただしこの既定値を適用してよいのは「閲覧」と「使用実績の記録」まで（下の
 * decideApprovalAccessible 系）。**承認書レコードそのものの変更・削除には適用しない**
 * （下の decideApprovalEditable 系）。承認番号・使用可能頭数・期間は規程上の記録であり、
 * 担当者が未設定だからといって全ログインユーザーが書き換え・削除してよい理由は無い。
 * 以前は両者が canManageApproval 1本に乗っていたため、担当者未設定の承認書を一般ユーザーが
 * 編集・削除できた（G1）。用途ごとに判定を分ける。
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
  const ownersByApproval = await ownerIdsByApproval(approvalIds);

  const out = new Set<number>();
  for (const id of approvalIds) {
    if (decideApprovalAccessible(ownersByApproval.get(id) ?? [], userId)) out.add(id);
  }
  return out;
}

/** 承認書IDごとの担当者ユーザーIDを1往復でまとめて引く。担当者ゼロのIDはキーを持たない。 */
async function ownerIdsByApproval(approvalIds: number[]): Promise<Map<number, number[]>> {
  const owners = await prisma.complianceOwner.findMany({
    where: { experimentApprovalId: { in: approvalIds } },
    select: { experimentApprovalId: true, userId: true },
  });

  const byApproval = new Map<number, number[]>();
  for (const o of owners) {
    const list = byApproval.get(o.experimentApprovalId) ?? [];
    list.push(o.userId);
    byApproval.set(o.experimentApprovalId, list);
  }
  return byApproval;
}

/** 承認書1件を閲覧・使用実績の記録の対象にできるか（担当者未設定＝可）。 */
export async function canManageApproval(approvalId: number): Promise<boolean> {
  return canAccessAllApprovals([approvalId]);
}

/**
 * 承認書レコード自体を変更・削除できるかの判定（DBもセッションも触らない純粋関数）。
 *
 * decideApprovalAccessible との唯一の違いは担当者未設定のときの答え。あちらは true
 * （制限なし）、こちらは false（admin のみ）。admin は呼び出し側で先に通すので、ここへは
 * 来ない。
 */
export function decideApprovalEditable(ownerIds: number[], userId: number | null): boolean {
  if (ownerIds.length === 0) return false; // 担当者未設定 = admin のみ
  return userId !== null && ownerIds.includes(userId);
}

/**
 * 渡した承認書のうち、レコード自体を変更・削除できるものの集合。admin は null（＝全件可）。
 * 一覧画面のボタン出し分けで N+1 を避けるために使う。
 */
export async function editableApprovalIds(approvalIds: number[]): Promise<Set<number> | null> {
  if (await isAdmin()) return null;
  if (approvalIds.length === 0) return new Set();

  const userId = await getCurrentUserId();
  const ownersByApproval = await ownerIdsByApproval(approvalIds);

  const out = new Set<number>();
  for (const id of approvalIds) {
    if (decideApprovalEditable(ownersByApproval.get(id) ?? [], userId)) out.add(id);
  }
  return out;
}

/** 承認書1件のレコード自体を変更・削除できるか（担当者未設定＝admin のみ）。 */
export async function canEditApproval(approvalId: number): Promise<boolean> {
  const editable = await editableApprovalIds([approvalId]);
  return editable === null || editable.has(approvalId);
}
