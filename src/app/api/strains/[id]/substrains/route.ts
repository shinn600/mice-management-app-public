import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { canAccessStrain } from '@/lib/strain-access';
import { requireSession, requireAdmin } from '@/lib/api-auth';

// サブ系統の追加・変更・削除は admin のみ（系統そのものと同じ運用方針）。
// 閲覧（GET）は系統アクセス制御（UserStrain）に従い、割り当てられた系統のサブ系統だけを返す。
//
// PUT / DELETE は対象のサブ系統をパスではなくクエリ `?subId=` で受け取るため、パスの系統IDを
// canAccessStrain で検証するだけでは不十分になる（許可された系統IDをパスに、未許可の系統に属する
// subId をクエリに渡せば通ってしまう）。そこで subId が本当にその系統のサブ系統かどうかも必ず
// 突き合わせる。下の resolveSubstrain がその役割。
async function resolveSubstrain(strainId: number, subIdRaw: string | null) {
  if (!subIdRaw) return { error: NextResponse.json({ error: 'subId required' }, { status: 400 }) };
  const subId = Number(subIdRaw);
  if (!Number.isInteger(subId)) {
    return { error: NextResponse.json({ error: 'Invalid subId' }, { status: 400 }) };
  }
  const substrain = await prisma.substrain.findUnique({
    where: { id: subId },
    select: { id: true, strainId: true },
  });
  if (!substrain) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  if (substrain.strainId !== strainId) {
    // 他系統のサブ系統を、許可された系統のパス経由で操作しようとしている。
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  return { subId };
}

// adminOnly=true の書き込み系では admin かどうかだけを見る（admin は全系統にアクセスできるので
// canAccessStrain の再確認は不要）。GET だけが系統アクセス制御を通る。
async function guard(params: Promise<{ id: string }>, adminOnly = false) {
  const denied = adminOnly ? await requireAdmin() : await requireSession();
  if (denied) return { error: denied };
  const { id } = await params;
  const strainId = Number(id);
  if (!Number.isInteger(strainId)) {
    return { error: NextResponse.json({ error: 'Invalid strain id' }, { status: 400 }) };
  }
  if (!adminOnly && !(await canAccessStrain(strainId))) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  return { strainId };
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(params);
  if (g.error) return g.error;

  const substrains = await prisma.substrain.findMany({
    where: { strainId: g.strainId },
    orderBy: { number: 'asc' },
  });
  return NextResponse.json(substrains);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(params, true);
  if (g.error) return g.error;

  const { number, color } = await request.json();
  if (number === undefined || number === null || typeof number !== 'number') {
    return NextResponse.json({ error: '番号は必須です' }, { status: 400 });
  }
  try {
    const substrain = await prisma.substrain.create({
      data: { number, color: color || '#4F46E5', strainId: g.strainId },
    });
    return NextResponse.json(substrain, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'この番号はすでに存在します' }, { status: 409 });
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(params, true);
  if (g.error) return g.error;

  const r = await resolveSubstrain(g.strainId, new URL(request.url).searchParams.get('subId'));
  if (r.error) return r.error;

  const { color } = await request.json();
  const substrain = await prisma.substrain.update({
    where: { id: r.subId },
    data: { color },
  });
  return NextResponse.json(substrain);
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(params, true);
  if (g.error) return g.error;

  const r = await resolveSubstrain(g.strainId, new URL(request.url).searchParams.get('subId'));
  if (r.error) return r.error;

  const inUse = await prisma.mouse.count({ where: { substrainId: r.subId } });
  if (inUse > 0) return NextResponse.json({ error: `このサブ系統は${inUse}匹の個体に使用されています` }, { status: 409 });
  await prisma.substrain.delete({ where: { id: r.subId } });
  return NextResponse.json({ ok: true });
}
