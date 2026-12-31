import { prisma } from '@/lib/prisma';
import { apiError } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { canAccessMouse } from '@/lib/strain-access';
import { canManageApproval } from '@/lib/compliance-access';
import { requireSession } from '@/lib/api-auth';
import { badPathId } from '@/lib/path-params';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  try {
    const { id } = await params;
    const badId = badPathId(id, 'approval id');
    if (badId) return badId;
    // 使用実績の記録も、その承認書の担当者（と admin）に限定する。
    if (!(await canManageApproval(Number(id)))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const body = await request.json();
    if (!(await canAccessMouse(body.mouseId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const usage = await prisma.complianceUsage.create({
      data: {
        experimentApprovalId: Number(id),
        mouseId: body.mouseId,
        usageDate: new Date(body.usageDate),
        purpose: body.purpose,
        note: body.note,
      },
    });
    return NextResponse.json(usage, { status: 201 });
  } catch (error: any) {
    return apiError(error);
  }
}
