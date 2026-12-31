import { NextResponse } from 'next/server';

/**
 * URL パスに埋め込まれた数値IDの検証（E3 対策）。
 *
 * もともと src/lib/breeding-access.ts に置いていたものを、交配以外のルートからも使えるよう
 * ここへ移した（breeding-access.ts からは再エクスポートしている）。
 *
 * 多くのルートが `Number(id)` をそのまま Prisma に渡していた。`Number('abc')` は NaN に
 * なり、Prisma のバリデーションエラー → 500 になる。アクセス制御は後段で効いているので
 * 権限の抜け道ではないが、入力の誤りは 400 で返すべきで、500 は「サーバー側の不具合」を
 * 意味してしまう。`Number('0x10')` が 16 になるような表記ゆれも入口で潰しておく。
 */

/** パスのIDを正の整数として読む。読めなければ 400 を返す。 */
export function parsePathId(raw: string, label: string) {
  // Number() は '0x10' や ' 1 ' や '1e3' も受けてしまうので、先に10進数の字面だけに限定する。
  const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isInteger(id) || id <= 0) {
    return { error: NextResponse.json({ error: `Invalid ${label}` }, { status: 400 }) };
  }
  return { id };
}

/**
 * parsePathId の「弾くだけ」版。既存ルートは後続で `Number(id)` を何度も使っているため、
 * 入口で1行だけ足して不正値を落とせるようにしてある。戻り値が null なら正常。
 */
export function badPathId(raw: string, label: string): NextResponse | null {
  return parsePathId(raw, label).error ?? null;
}
