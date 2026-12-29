import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { rackCreateSchema } from '@/lib/validators';
import { requireSession, requireAdmin } from '@/lib/api-auth';

export async function GET() {
  const denied = await requireSession();
  if (denied) return denied;

  const racks = await prisma.rack.findMany({
    include: { _count: { select: { cages: true } } },
    orderBy: { name: 'asc' },
  });
  return NextResponse.json(racks);
}

// ラックの登録・変更・削除は admin のみ（運用方針）。一覧の閲覧は全ユーザー。
export async function POST(request: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  try {
    const body = await request.json();
    const data = rackCreateSchema.parse(body);
    const rack = await prisma.rack.create({ data });
    return NextResponse.json(rack, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Validation error' }, { status: 400 });
  }
}
