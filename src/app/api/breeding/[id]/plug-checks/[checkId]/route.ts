import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/api-auth';
import { guardMatingPair, guardPlugCheckOfPair } from '@/lib/breeding-access';

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; checkId: string }> }
) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id, checkId } = await params;
  // ペアへのアクセス可否だけでなく、そのプラグチェックが本当にこのペアのものかも確かめる
  // （パスの checkId は任意の値を渡せるため。詳細は breeding-access.ts）。
  const pair = await guardMatingPair(id);
  if (pair.error) return pair.error;
  const target = await guardPlugCheckOfPair(pair.pairId, checkId);
  if (target.error) return target.error;

  await prisma.plugCheck.delete({ where: { id: target.checkId } });
  return NextResponse.json({ success: true });
}
