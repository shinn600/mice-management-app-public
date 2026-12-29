import { NextResponse } from 'next/server';
import { ZodError } from 'zod';

/**
 * 例外を利用者向けの応答に変換する（N5 対策）。
 *
 * 以前は `catch (e) { return ...{ error: e.message } }` としていたため、zod の検証エラー
 * （利用者に見せるべきもの）と、Prisma や実行時の内部エラー（制約名・クエリ・パスなどを
 * 含み得るもの）が同じ経路で外に出ていた。ここで区別する:
 *
 *   - zod の検証エラー … そのまま見せる。どの項目が不正かを伝えないと直しようがない
 *   - 一意制約違反(P2002) … 「すでに登録済み」と伝える。これは利用者が直せる種類の失敗
 *   - それ以外         … 固定文言のみ返し、詳細は console.error でサーバーログにだけ残す
 */
/**
 * Prisma の一意制約違反(P2002)なら、違反したフィールド名の配列を返す。違反でなければ null。
 * 呼び出し側で「このユーザーIDは使われています」のように項目ごとの文言を出すために使う。
 */
export function uniqueViolationFields(error: unknown): string[] | null {
  if (!error || typeof error !== 'object') return null;
  const e = error as { code?: unknown; meta?: { target?: unknown } };
  if (e.code !== 'P2002') return null;
  const target = e.meta?.target;
  if (Array.isArray(target)) return target.map(String);
  if (typeof target === 'string') return [target];
  return [];
}

export function apiError(
  error: unknown,
  fallback = '入力内容を確認してください',
  status = 400,
): NextResponse {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: error.issues[0]?.message ?? fallback }, { status: 400 });
  }
  if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002') {
    return NextResponse.json({ error: 'すでに同じ値が登録されています' }, { status: 409 });
  }
  console.error('[api]', error);
  return NextResponse.json({ error: fallback }, { status });
}
