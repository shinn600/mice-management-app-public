import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/api-auth';

// 変更・削除は admin のみ（POST /api/racks と同じ運用方針）。
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await params;
  const body = await request.json();
  const rack = await prisma.rack.update({ where: { id: Number(id) }, data: body });
  return NextResponse.json(rack);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await params;
  await prisma.rack.delete({ where: { id: Number(id) } });
  return NextResponse.json({ success: true });
}
