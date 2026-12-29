import { prisma } from '@/lib/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { canAccessMouse, getAllowedStrainIds } from '@/lib/strain-access';
import { requireSession } from '@/lib/api-auth';

interface PedigreeNode {
  id: number;
  mouseCode: string;
  sex: string;
  strain: { name: string; color: string };
  substrain: { number: number; color: string } | null;
  genotype: string | null;
  father: PedigreeNode | null;
  mother: PedigreeNode | null;
  /** アクセス権のない系統の祖先。つながりだけ残して中身を伏せたノード。 */
  restricted?: boolean;
}

// 起点のマウスにだけ canAccessMouse をかけても、祖先をたどる過程でアクセス権のない系統の
// マウスID・系統名・サブ系統・遺伝子型が読めてしまう（N4）。交配由来の個体では親が別系統で
// あることが普通なので、祖先を丸ごと消すと系譜表示が成立しない。そこで「そこに親がいる」と
// いう系譜のつながりは残したまま、識別につながる中身だけを伏せる。
// allowedStrainIds が null のとき（admin）は何も伏せない。
async function fetchAncestors(
  mouseId: number,
  depth: number,
  allowedStrainIds: number[] | null,
): Promise<PedigreeNode | null> {
  if (depth <= 0) return null;

  const mouse = await prisma.mouse.findUnique({
    where: { id: mouseId },
    include: { strain: true, substrain: true, genotypingRecords: true },
  });

  if (!mouse) return null;

  const father = mouse.fatherId ? await fetchAncestors(mouse.fatherId, depth - 1, allowedStrainIds) : null;
  const mother = mouse.motherId ? await fetchAncestors(mouse.motherId, depth - 1, allowedStrainIds) : null;

  if (allowedStrainIds !== null && !allowedStrainIds.includes(mouse.strainId)) {
    return {
      id: mouse.id,
      mouseCode: '',
      sex: mouse.sex,
      strain: { name: '', color: '#cbd5e1' },
      substrain: null,
      genotype: null,
      father,
      mother,
      restricted: true,
    };
  }

  const genotype = mouse.genotypingRecords.length > 0
    ? mouse.genotypingRecords.map(g => g.genotypeLabel).join(', ')
    : null;

  return {
    id: mouse.id,
    mouseCode: mouse.mouseCode,
    sex: mouse.sex,
    strain: { name: mouse.strain.name, color: mouse.strain.color },
    substrain: mouse.substrain ? { number: mouse.substrain.number, color: mouse.substrain.color } : null,
    genotype,
    father,
    mother,
  };
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireSession();
  if (denied) return denied;

  const { id } = await params;
  const decoded = decodeURIComponent(id);
  let numericId: number;
  if (/^\d+$/.test(decoded)) {
    numericId = Number(decoded);
  } else {
    const mouse = await prisma.mouse.findUnique({ where: { mouseCode: decoded }, select: { id: true } });
    if (!mouse) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    numericId = mouse.id;
  }
  if (!(await canAccessMouse(numericId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const pedigree = await fetchAncestors(numericId, 4, await getAllowedStrainIds());
  if (!pedigree) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(pedigree);
}
