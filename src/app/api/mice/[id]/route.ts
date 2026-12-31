import { prisma } from '@/lib/prisma';
import { apiError } from '@/lib/api-error';
import { NextRequest, NextResponse } from 'next/server';
import {
  canAccessAllMice,
  canAccessMouse,
  canAccessStrain,
  canAccessSubstrain,
  getAllowedStrainIds,
} from '@/lib/strain-access';
import { canUseCage } from '@/lib/cage-access';
import { accessibleApprovalIds } from '@/lib/compliance-access';
import { maskRestrictedMice, maskRestrictedMouse } from '@/lib/mouse-visibility';
import { requireSession } from '@/lib/api-auth';

async function resolveMouseId(param: string): Promise<number | null> {
  const decoded = decodeURIComponent(param);
  if (/^\d+$/.test(decoded)) {
    return Number(decoded);
  }
  const mouse = await prisma.mouse.findUnique({
    where: { mouseCode: decoded },
    select: { id: true },
  });
  return mouse?.id ?? null;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  const numericId = await resolveMouseId(id);
  if (numericId === null) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!(await canAccessMouse(numericId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const mouse = await prisma.mouse.findUnique({
    where: { id: numericId },
    include: {
      strain: true,
      substrain: true,
      cage: true,
      father: { include: { strain: true } },
      mother: { include: { strain: true } },
      childrenAsFather: { include: { strain: true } },
      childrenAsMother: { include: { strain: true } },
      genotypingRecords: true,
      litter: true,
      complianceUsages: { include: { experimentApproval: true } },
      matingPairsAsMale: {
        orderBy: { startDate: 'desc' },
        include: { female: { include: { strain: true } }, cage: true },
      },
      matingPairsAsFemale: {
        orderBy: { startDate: 'desc' },
        include: { male: { include: { strain: true } }, cage: true },
      },
    },
  });
  if (!mouse) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // 閲覧権限のない承認書の番号・内容を個体詳細から漏らさない。件数だけ残して、
  // 「この個体には他にも使用実績がある」ことは分かるようにする（ケージ画面と同じ方針）。
  const usageApprovalIds = mouse.complianceUsages.map(u => u.experimentApprovalId);
  const accessible = await accessibleApprovalIds(usageApprovalIds);
  const visibleUsages = accessible === null
    ? mouse.complianceUsages
    : mouse.complianceUsages.filter(u => accessible.has(u.experimentApprovalId));

  // 親・子・交配相手はアクセス権のない系統であり得るので、系譜API と同じ方針で中身を伏せる
  // （つながりは残す）。この include は起点のマウスの canAccessMouse を通っただけで、
  // 関連先の系統は何も確かめていなかった（E1）。詳細は src/lib/mouse-visibility.ts。
  const allowedStrainIds = await getAllowedStrainIds();

  return NextResponse.json({
    ...mouse,
    father: maskRestrictedMouse(mouse.father, allowedStrainIds),
    mother: maskRestrictedMouse(mouse.mother, allowedStrainIds),
    childrenAsFather: maskRestrictedMice(mouse.childrenAsFather, allowedStrainIds),
    childrenAsMother: maskRestrictedMice(mouse.childrenAsMother, allowedStrainIds),
    matingPairsAsMale: mouse.matingPairsAsMale.map(p => ({
      ...p,
      female: maskRestrictedMouse(p.female, allowedStrainIds),
    })),
    matingPairsAsFemale: mouse.matingPairsAsFemale.map(p => ({
      ...p,
      male: maskRestrictedMouse(p.male, allowedStrainIds),
    })),
    complianceUsages: visibleUsages,
    hiddenUsageCount: mouse.complianceUsages.length - visibleUsages.length,
  });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  try {
    const { id } = await params;
    const numericId = await resolveMouseId(id);
    if (numericId === null) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (!(await canAccessMouse(numericId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    const body = await request.json();

    // 以下の関連先チェックは、送られてきたときは必ず実行する。`if (body.x && ...)` と真偽値で
    // 括ると 0 を渡すだけで検査ごと飛ばせる（mice POST にあった C2 と同じ形）。
    // null は「外す」操作なので検査不要、0 や不正値は検査に落として 403/400 にする。
    if ('strainId' in body && body.strainId !== null) {
      if (!(await canAccessStrain(Number(body.strainId)))) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    }
    // 親individual・サブ系統は検査が無く、他系統のIDを指定して個体詳細から中身を読み出せた（E1）。
    const relatedMiceIds = [body.fatherId, body.motherId]
      .filter((v) => v !== undefined && v !== null && v !== '')
      .map(Number);
    if (relatedMiceIds.length > 0 && !(await canAccessAllMice(relatedMiceIds))) {
      return NextResponse.json({ error: '指定された親個体は参照できません' }, { status: 403 });
    }
    if ('substrainId' in body && body.substrainId !== null && body.substrainId !== '') {
      if (!(await canAccessSubstrain(Number(body.substrainId)))) {
        return NextResponse.json({ error: '指定されたサブ系統は参照できません' }, { status: 403 });
      }
    }
    // 移動先のケージが使えるかを確認する（ケージから出す cageId=null / '' は制限しない）。
    if ('cageId' in body && body.cageId !== null && body.cageId !== '') {
      const cageId = Number(body.cageId);
      // 0 や負数は「ケージから出す」と区別がつかないまま通っていた（下の代入で null に化ける）。
      // 意図のはっきりしない入力は 400 で止める。
      if (!Number.isInteger(cageId) || cageId <= 0) {
        return NextResponse.json({ error: 'Invalid cage id' }, { status: 400 });
      }
      if (!(await canUseCage(cageId))) {
        return NextResponse.json({ error: 'このケージは使用できません' }, { status: 403 });
      }
    }

    // Only include fields that were explicitly sent in the request body
    const data: Record<string, any> = {};
    if ('mouseCode' in body) data.mouseCode = body.mouseCode;
    if ('sex' in body) data.sex = body.sex;
    if ('birthDate' in body) data.birthDate = body.birthDate ? new Date(body.birthDate) : null;
    if ('strainId' in body) data.strainId = Number(body.strainId);
    if ('substrainId' in body) data.substrainId = body.substrainId ? Number(body.substrainId) : null;
    if ('fatherId' in body) data.fatherId = body.fatherId ? Number(body.fatherId) : null;
    if ('motherId' in body) data.motherId = body.motherId ? Number(body.motherId) : null;
    if ('status' in body) data.status = body.status;
    if ('identificationMethod' in body) data.identificationMethod = body.identificationMethod || null;
    if ('identificationDetail' in body) data.identificationDetail = body.identificationDetail || null;
    if ('identificationNote' in body) data.identificationNote = body.identificationNote || null;
    if ('cageId' in body) {
      data.cageId = body.cageId ? Number(body.cageId) : null;
    } else if ('status' in body && (body.status === 'dead' || body.status === 'processed')) {
      // Clear cage when mouse dies or is processed (unless cageId is explicitly set in same request)
      data.cageId = null;
    }
    if ('note' in body) data.note = body.note || null;

    const mouse = await prisma.mouse.update({
      where: { id: numericId },
      data,
    });
    return NextResponse.json(mouse);
  } catch (error: any) {
    return apiError(error);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  const numericId = await resolveMouseId(id);
  if (numericId === null) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!(await canAccessMouse(numericId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  await prisma.mouse.delete({ where: { id: numericId } });
  return NextResponse.json({ success: true });
}
