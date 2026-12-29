import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { cageCreateSchema } from '@/lib/validators';
import { requireSession } from '@/lib/api-auth';
import { usableCageIds } from '@/lib/cage-access';

export async function GET() {
  const denied = await requireSession();
  if (denied) return denied;

  const cages = await prisma.cage.findMany({
    include: { rack: true, _count: { select: { mice: true } } },
    orderBy: { cageCode: 'asc' },
  });
  // canUse は画面でボタンを出し分けるための情報。実際の可否は書き込み時にサーバ側で
  // 毎回判定しており、この値を信用して認可しているわけではない。
  const usable = await usableCageIds(cages.map((c) => c.id));
  return NextResponse.json(
    cages.map((c) => ({ ...c, canUse: usable === null || usable.has(c.id) })),
  );
}

export async function POST(request: NextRequest) {
  const denied = await requireSession();
  if (denied) return denied;

  try {
    const body = await request.json();
    const data = cageCreateSchema.parse(body);
    const cage = await prisma.cage.create({ data });
    return NextResponse.json(cage, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Validation error' }, { status: 400 });
  }
}
