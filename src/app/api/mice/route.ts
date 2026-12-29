import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { mouseCreateSchema } from '@/lib/validators';
import { pcrResultToGenotype } from '@/lib/genotype';
import { auth } from '@/auth';
import { getAllowedStrainIds, canAccessStrain } from '@/lib/strain-access';
import { requireSession } from '@/lib/api-auth';
import { canUseCage } from '@/lib/cage-access';

export async function GET(request: NextRequest) {
  const denied = await requireSession();
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const strainId = searchParams.get('strainId');
  const substrainId = searchParams.get('substrainId');
  const sex = searchParams.get('sex');
  const status = searchParams.get('status');
  const search = searchParams.get('search');

  const allowedIds = await getAllowedStrainIds();
  const where: any = {};
  // The requested strain must be INTERSECTED with the caller's allow-list, never substituted
  // for it: assigning `where.strainId = Number(strainId)` after the allow-list filter used to
  // overwrite that filter outright, so `?strainId=<not assigned>` returned every mouse of a
  // strain the user has no access to. allowedIds === null means admin (unrestricted).
  if (strainId) {
    const requested = Number(strainId);
    if (!Number.isInteger(requested)) {
      return NextResponse.json({ error: 'Invalid strainId' }, { status: 400 });
    }
    if (allowedIds !== null && !allowedIds.includes(requested)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    where.strainId = requested;
  } else if (allowedIds !== null) {
    where.strainId = { in: allowedIds };
  }
  if (substrainId) where.substrainId = Number(substrainId);
  if (sex) where.sex = sex;
  if (status) where.status = status;
  if (search) where.mouseCode = { contains: search };

  if (searchParams.get('countOnly') === '1') {
    const count = await prisma.mouse.count({ where });
    return NextResponse.json({ count });
  }

  const mice = await prisma.mouse.findMany({
    where,
    include: {
      strain: true,
      substrain: true,
      cage: true,
      genotypingRecords: true,
      father: true,
      mother: true,
    },
    orderBy: { mouseCode: 'desc' },
  });
  return NextResponse.json(mice);
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    const createdBy = (session?.user as any)?.name ?? null;
    const body = await request.json();
    const data = mouseCreateSchema.parse(body);
    if (data.strainId && !(await canAccessStrain(Number(data.strainId)))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    // 他グループが使用中のケージへマウスを入れられないようにする（空のケージは誰でも可）。
    if (data.cageId && !(await canUseCage(Number(data.cageId)))) {
      return NextResponse.json({ error: 'このケージは使用できません' }, { status: 403 });
    }
    const mouse = await prisma.mouse.create({
      data: {
        ...data,
        birthDate: data.birthDate ? new Date(data.birthDate) : null,
        createdBy,
      },
    });
    return NextResponse.json(mouse, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Validation error' }, { status: 400 });
  }
}
