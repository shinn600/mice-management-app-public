/**
 * 他系統のマウスを「つながりは残したまま中身だけ伏せる」形に畳む（E1 対策）。
 *
 * 個体詳細API（GET /api/mice/[id]）は父・母・子・交配相手を include で丸ごと返していた。
 * 系統をまたぐ親子関係は交配では普通に発生する（src/app/api/mice/[id]/pedigree/route.ts の
 * コメント参照）ため、これはアクセス権のない系統のマウスコード・系統名・備考・識別情報が
 * そのまま読めることを意味していた。さらに fatherId / motherId は書き込み時に検査されて
 * いなかったので、自分のマウスの親に任意のIDを指定すれば**どのマウスでも**読み出せた。
 *
 * 方針は系譜API（N4）と同じ：「そこに個体がいる」という関係は残し、識別につながる中身だけ
 * 伏せる。系譜表示や子リストが成立しなくなるため、丸ごと消すことはしない。
 *
 * **意図的に allowlist（許可列挙）で組み立てている。** 伏せたい項目を一つずつ空にする
 * denylist 方式だと、schema.prisma に列を足したときに黙って漏れ始める。ここに書いていない
 * 項目は出ない、という形にしておけば、将来の列追加が既定で安全側に倒れる。
 */

/** マスク判定に必要な最小限の形。Prisma の Mouse はこれを満たす。 */
export interface MouseLike {
  id: number;
  sex: string;
  strainId: number;
}

/** 伏せたあとの形。UI が触る項目（id / mouseCode / sex / strain.color）は残す。 */
export interface MaskedMouse {
  id: number;
  mouseCode: string;
  sex: string;
  strainId: null;
  strain: { name: string; color: string };
  /** 画面側で「権限がないので伏せている」と示すための印。系譜APIの restricted と同じ意味。 */
  restricted: true;
}

/** 系譜API と色をそろえる（閲覧できないノードのグレー）。 */
const RESTRICTED_COLOR = '#cbd5e1';

function mask(mouse: MouseLike): MaskedMouse {
  return {
    id: mouse.id,
    mouseCode: '',
    sex: mouse.sex,
    strainId: null,
    strain: { name: '', color: RESTRICTED_COLOR },
    restricted: true,
  };
}

/**
 * 1頭を必要に応じて伏せる。allowedStrainIds が null（admin）のときは何もしない。
 * null / undefined はそのまま返す（親が未設定のケース）。
 */
export function maskRestrictedMouse<T extends MouseLike>(
  mouse: T | null | undefined,
  allowedStrainIds: number[] | null,
): T | MaskedMouse | null | undefined {
  if (mouse == null) return mouse;
  if (allowedStrainIds === null) return mouse; // admin は無制限
  if (allowedStrainIds.includes(mouse.strainId)) return mouse;
  return mask(mouse);
}

/** 配列版（子リスト・交配相手の一覧用）。 */
export function maskRestrictedMice<T extends MouseLike>(
  mice: T[] | null | undefined,
  allowedStrainIds: number[] | null,
): (T | MaskedMouse)[] {
  if (!mice) return [];
  if (allowedStrainIds === null) return mice; // admin は無制限
  return mice.map((m) => (allowedStrainIds.includes(m.strainId) ? m : mask(m)));
}
