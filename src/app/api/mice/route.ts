import { prisma } from '@/lib/prisma';
import { apiError } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import { mouseCreateSchema } from '@/lib/validators';
import { pcrResultToGenotype } from '@/lib/genotype';
import { auth } from '@/auth';
import {
  getAllowedStrainIds,
  canAccessStrain,
  canAccessAllMice,
  canAccessSubstrain,
} from '@/lib/strain-access';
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
    // 中央ゲートを必ず通す。以前は auth() を直接呼ぶだけで requireSession() が無く、
    // 未認証でも getAllowedStrainIds() が [] を返すおかげで「たまたま」閉じていた。
    // 「全APIルートが中央ゲートを通る」という不変条件は、偶然ではなく明示で守る。
    const denied = await requireSession();
    if (denied) return denied;

    const session = await auth();
    const createdBy = (session?.user as any)?.name ?? null;
    const body = await request.json();
    const data = mouseCreateSchema.parse(body);
    // 系統の確認は無条件に行う。以前は `if (data.strainId && ...)` と条件付きだったため、
    // strainId に 0（偽値）を渡すと検査ごと飛ばせた（その先はFK違反で500になっていた）。
    if (!(await canAccessStrain(data.strainId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    // 親individual・サブ系統も検査する。PUT と同様、ここに検査が無かったため作成時点でも
    // 他系統のマウスを親に指定でき、個体詳細API経由で中身を読み出せた（E1）。
    const relatedMiceIds = [data.fatherId, data.motherId].filter(
      (v): v is number => v !== undefined && v !== null,
    );
    if (relatedMiceIds.length > 0 && !(await canAccessAllMice(relatedMiceIds))) {
      return NextResponse.json({ error: '指定された親個体は参照できません' }, { status: 403 });
    }
    if (data.substrainId != null && !(await canAccessSubstrain(data.substrainId))) {
      return NextResponse.json({ error: '指定されたサブ系統は参照できません' }, { status: 403 });
    }
    // 他グループが使用中のケージへマウスを入れられないようにする（空のケージは誰でも可）。
    if (data.cageId != null && !(await canUseCage(Number(data.cageId)))) {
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
    return apiError(error);
  }
}
