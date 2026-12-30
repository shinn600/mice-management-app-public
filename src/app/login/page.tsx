import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import LoginForm from './LoginForm';

/**
 * 初回起動（アカウントが1件も無い状態）では /setup へ送る。
 *
 * middleware (`proxy.ts`) は未認証のアクセスを /login に集めるため、セットアップ前の
 * 利用者には「入力しても絶対に通らないログイン画面」だけが見える状態だった。
 *
 * 判定をサーバー側に置いた理由:
 *   - middleware は Edge 実行で Prisma を使えないため、件数を数えられない
 *   - クライアントで数えると、リダイレクト前にログイン画面が一瞬見えてしまう
 *
 * `force-dynamic` は必須。これが無いとビルド時に静的生成され、**そのときの件数が
 * 焼き込まれて**以後リダイレクトの判定が更新されなくなる。
 */
export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  if ((await prisma.user.count()) === 0) redirect('/setup');
  return <LoginForm />;
}
