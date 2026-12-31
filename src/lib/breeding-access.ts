import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { canAccessMatingPair } from '@/lib/strain-access';

/**
 * 交配ペア配下のネストしたAPI（出産記録・プラグチェック）用のアクセスゲート。
 *
 * パスの交配ペアIDを canAccessMatingPair で確認するだけでは不十分だった。
 * 子レコードのIDもパスから来るため、「自分がアクセスできるペアID」と
 * 「他人のペアに属する子レコードID」を組み合わせると、他人のデータを操作できてしまう（IDOR）。
 *   例: PUT /api/breeding/<自分のペアID>/litters/<他人の出産記録ID>
 * そこで子レコードを先に読み、その matingPairId がパスのペアIDと一致することまで必ず突き合わせる。
 *
 * 同じ攻撃に対する既存の防御が src/app/api/strains/[id]/substrains/route.ts の
 * resolveSubstrain にある。方針（不一致は403・不在は404）はそれに合わせた。
 *
 * 呼び出し側は必ず先に requireSession() を通すこと。未認証では getAllowedStrainIds() が []
 * を返すので canAccessMatingPair は false になるが、401 ではなく 403 を返してしまう。
 */

/** パスのIDを正の整数として読む。読めなければ 400。 */
export function parsePathId(raw: string, label: string) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: NextResponse.json({ error: `Invalid ${label}` }, { status: 400 }) };
  }
  return { id };
}

/** パスの交配ペアIDを検証し、現在のユーザーがそのペアにアクセスできるか確かめる。 */
export async function guardMatingPair(idRaw: string) {
  const p = parsePathId(idRaw, 'mating pair id');
  if (p.error) return { error: p.error };
  if (!(await canAccessMatingPair(p.id))) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  return { pairId: p.id };
}

/** 出産記録が本当にそのペアのものか確かめる。guardMatingPair を通したあとに必ず呼ぶ。 */
export async function guardLitterOfPair(pairId: number, litterIdRaw: string) {
  const p = parsePathId(litterIdRaw, 'litter id');
  if (p.error) return { error: p.error };
  const litter = await prisma.litter.findUnique({
    where: { id: p.id },
    select: { matingPairId: true },
  });
  if (!litter) {
    return { error: NextResponse.json({ error: 'Litter not found' }, { status: 404 }) };
  }
  if (litter.matingPairId !== pairId) {
    // 他人のペアの出産記録を、自分がアクセスできるペアのパス経由で操作しようとしている。
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  return { litterId: p.id };
}

/** プラグチェックが本当にそのペアのものか確かめる。guardMatingPair を通したあとに必ず呼ぶ。 */
export async function guardPlugCheckOfPair(pairId: number, checkIdRaw: string) {
  const p = parsePathId(checkIdRaw, 'plug check id');
  if (p.error) return { error: p.error };
  const check = await prisma.plugCheck.findUnique({
    where: { id: p.id },
    select: { matingPairId: true },
  });
  if (!check) {
    return { error: NextResponse.json({ error: 'Plug check not found' }, { status: 404 }) };
  }
  if (check.matingPairId !== pairId) {
    // 他人のペアのプラグチェックを、自分がアクセスできるペアのパス経由で削除しようとしている。
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  return { checkId: p.id };
}
