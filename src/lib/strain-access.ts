import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';

/**
 * Returns the signed-in user's numeric ID, or null if it cannot be determined.
 *
 * Use this — never the display name — whenever a write depends on *which* user is acting:
 * `User.name` has no unique constraint, so a name lookup can resolve to the wrong account.
 * auth.config.ts propagates the ID into the session; the name lookup below only covers
 * sessions issued before that change (and tolerates a missing/duplicate name by failing closed).
 */
export async function getCurrentUserId(): Promise<number | null> {
  const session = await auth();
  if (!session?.user) return null;

  const sessionId = (session.user as any).id;
  if (sessionId != null && /^\d+$/.test(String(sessionId))) return Number(sessionId);

  const name = (session.user as any).name;
  if (!name) return null;
  const matches = await prisma.user.findMany({
    where: { OR: [{ username: name }, { name }] },
    select: { id: true },
    take: 2,
  });
  return matches.length === 1 ? matches[0].id : null;
}

/**
 * Returns the list of strain IDs the current user is allowed to access.
 * - admin users: returns null (no restriction — all strains allowed)
 * - regular users with no explicit assignments: returns [] (no access)
 * - regular users with assignments: returns the assigned strain ID array
 */
export async function getAllowedStrainIds(): Promise<number[] | null> {
  // 以前はセッションの表示名で findFirst していたが、User.name には一意制約が無いため、
  // 同じ表示名のユーザーが2人いると**他人の系統アクセス権を引き継いで**しまっていた。IDで引く。
  // ロールもトークンの値ではなくDBの現在値を見る（降格を即時反映するため。N1対策）。
  const userId = await getCurrentUserId();
  if (userId === null) return [];

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, allowedStrains: { select: { strainId: true } } },
  });

  if (!user) return [];
  if (user.role === 'admin') return null; // null = unrestricted
  return user.allowedStrains.map((us) => us.strainId);
}

/**
 * Builds a Prisma where clause fragment for strainId filtering.
 * Returns {} if unrestricted (admin), or { strainId: { in: [...] } } for restricted users.
 */
export async function strainWhereClause(): Promise<Record<string, any>> {
  const ids = await getAllowedStrainIds();
  if (ids === null) return {}; // admin - no restriction
  return { strainId: { in: ids } };
}

/**
 * Check if the current user has access to a specific strain ID.
 * Returns true for admins (unrestricted) or if strainId is in user's allowed list.
 */
export async function canAccessStrain(strainId: number): Promise<boolean> {
  const ids = await getAllowedStrainIds();
  if (ids === null) return true; // admin
  return ids.includes(strainId);
}

/**
 * Check if the current user has access to a mouse by its ID.
 * Looks up the mouse's strainId and checks access.
 */
export async function canAccessMouse(mouseId: number): Promise<boolean> {
  const ids = await getAllowedStrainIds();
  if (ids === null) return true;
  const mouse = await prisma.mouse.findUnique({
    where: { id: mouseId },
    select: { strainId: true },
  });
  if (!mouse) return false;
  return ids.includes(mouse.strainId);
}

/**
 * Check if the current user has access to a mating pair by its ID.
 * Checks the male's strain.
 */
export async function canAccessMatingPair(pairId: number): Promise<boolean> {
  const ids = await getAllowedStrainIds();
  if (ids === null) return true;
  const pair = await prisma.matingPair.findUnique({
    where: { id: pairId },
    include: { male: { select: { strainId: true } } },
  });
  if (!pair) return false;
  return ids.includes(pair.male.strainId);
}

/**
 * 渡したマウスすべてにアクセスできるならtrue（1往復で判定）。空配列は「対象なし」でtrue。
 *
 * 親individual（fatherId / motherId）の書き込み検査に使う。以前はこの検査が無く、自分の
 * マウスの親に他系統のマウスIDを指定でき、そのうえ個体詳細APIが親を伏せずに返していたため、
 * **任意のマウスの全項目を読み出せた**（E1）。系統アクセス制御そのものの迂回だった。
 */
export async function canAccessAllMice(mouseIds: number[]): Promise<boolean> {
  const ids = await getAllowedStrainIds();
  if (ids === null) return true; // admin
  const unique = [...new Set(mouseIds)];
  if (unique.length === 0) return true;

  const mice = await prisma.mouse.findMany({
    where: { id: { in: unique } },
    select: { id: true, strainId: true },
  });
  // 存在しないIDは false（外部キー違反で500にするのではなく、ここで403/400に倒す）。
  if (mice.length !== unique.length) return false;
  return mice.every((m) => ids.includes(m.strainId));
}

/**
 * サブ系統が、自分のアクセスできる系統に属しているか。
 * サブ系統の登録・編集は admin 限定だが、「どのマウスにどのサブ系統を付けるか」は一般ユーザーも
 * 行うため、付け先として他系統のサブ系統を指定できないようにする（E1）。
 */
export async function canAccessSubstrain(substrainId: number): Promise<boolean> {
  const ids = await getAllowedStrainIds();
  if (ids === null) return true; // admin

  const substrain = await prisma.substrain.findUnique({
    where: { id: substrainId },
    select: { strainId: true },
  });
  if (!substrain) return false;
  return ids.includes(substrain.strainId);
}
