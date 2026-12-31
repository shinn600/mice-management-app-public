import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/api-auth';
import { rackUpdateSchema } from '@/lib/validators';
import { apiError } from '@/lib/api-error';
import { badPathId } from '@/lib/path-params';

// 変更・削除は admin のみ（POST /api/racks と同じ運用方針）。
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await params;

  const badId = badPathId(id, 'rack id');

  if (badId) return badId;
  try {
    // ケージ側と同じ理由で、受け取ったボディをそのまま渡さない（cages/[id] のコメント参照）。
    const data = rackUpdateSchema.parse(await request.json());
    const rack = await prisma.rack.update({ where: { id: Number(id) }, data });
    return NextResponse.json(rack);
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await params;

  const badId = badPathId(id, 'rack id');

  if (badId) return badId;
  await prisma.rack.delete({ where: { id: Number(id) } });
  return NextResponse.json({ success: true });
}
