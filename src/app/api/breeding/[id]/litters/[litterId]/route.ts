import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/api-auth';
import { guardLitterOfPair, guardMatingPair } from '@/lib/breeding-access';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; litterId: string }> }
) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id, litterId } = await params;
  // ペアへのアクセス可否だけでなく、その出産記録が本当にこのペアのものかも確かめる
  // （パスの litterId は任意の値を渡せるため。詳細は breeding-access.ts）。
  const pair = await guardMatingPair(id);
  if (pair.error) return pair.error;
  const target = await guardLitterOfPair(pair.pairId, litterId);
  if (target.error) return target.error;

  const body = await request.json();
  const litter = await prisma.litter.update({
    where: { id: target.litterId },
    data: {
      birthDate: body.birthDate ? new Date(body.birthDate) : undefined,
      pupCount: body.pupCount ? Number(body.pupCount) : undefined,
      note: body.note ?? null,
    },
  });
  return NextResponse.json(litter);
}
