import { NextRequest, NextResponse } from 'next/server';
import { apiError } from '@/lib/api-error';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/api-auth';
import { badPathId } from '@/lib/path-params';

// GET /api/users/[id]/strains — Get strain assignments for a user
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { id } = await params;

    const badId = badPathId(id, 'user id');

    if (badId) return badId;
    const assignments = await prisma.userStrain.findMany({
      where: { userId: Number(id) },
      select: { strainId: true },
    });

    return NextResponse.json(assignments.map((a) => a.strainId));
  } catch (e: any) {
    console.error('GET /api/users/[id]/strains error:', e);
    return apiError(e, 'サーバー側で問題が発生しました', 500);
  }
}

// PUT /api/users/[id]/strains — Replace strain assignments for a user
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const denied = await requireAdmin();
    if (denied) return denied;

    const { id } = await params;

    const badId = badPathId(id, 'user id');

    if (badId) return badId;
    const userId = Number(id);
    const body = await req.json();
    const strainIds: unknown = body.strainIds;

    if (!Array.isArray(strainIds)) {
      return NextResponse.json({ error: 'strainIds must be an array' }, { status: 400 });
    }
    // 中身も検証する。以前は未検証のまま Prisma に渡していたので、文字列や小数を混ぜると
    // 「全削除したあとで作成に失敗」し、その利用者の系統権限が消えたまま 500 で終わっていた。
    if (!strainIds.every((v) => Number.isInteger(v) && (v as number) > 0)) {
      return NextResponse.json({ error: 'strainIds must be positive integers' }, { status: 400 });
    }
    const uniqueStrainIds = [...new Set(strainIds as number[])];
    // 存在しない系統IDは外部キー違反で 500 になっていた。入力の誤りなので 400 で返す。
    if (uniqueStrainIds.length > 0) {
      const found = await prisma.strain.count({ where: { id: { in: uniqueStrainIds } } });
      if (found !== uniqueStrainIds.length) {
        return NextResponse.json({ error: '存在しない系統が含まれています' }, { status: 400 });
      }
    }

    // 「全削除 → 作り直し」はトランザクションで囲む（E6）。囲まないと途中で失敗したときに
    // 権限が部分的に消えた状態で確定してしまう。権限を失う方向なので危険側ではないが、
    // 管理者には成功/失敗しか見えず、中途半端な状態に気づけない。
    await prisma.$transaction([
      prisma.userStrain.deleteMany({ where: { userId } }),
      ...uniqueStrainIds.map((strainId) =>
        prisma.userStrain.create({ data: { userId, strainId } }),
      ),
    ]);

    // Return the saved IDs for confirmation
    const saved = await prisma.userStrain.findMany({
      where: { userId },
      select: { strainId: true },
    });

    return NextResponse.json(saved.map((s) => s.strainId));
  } catch (e: any) {
    console.error('PUT /api/users/[id]/strains error:', e);
    return apiError(e, 'サーバー側で問題が発生しました', 500);
  }
}
