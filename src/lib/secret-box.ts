import crypto from 'crypto';

/**
 * AppSetting に保存する秘密値（現状は SMTP の Gmail アプリパスワード）の暗号化（E5 対策）。
 *
 * これまで smtpPass は dev.db に平文で入っていた。DB 本体は 600 で置いてあるものの、
 * デプロイのたびにバックアップを取るため同じ平文を含むコピーがサーバー上に十数個たまり、
 * 「DBのコピー＝そのまま使える Gmail 認証情報」という状態になっていた。
 *
 * 鍵は AUTH_SECRET から導出する。AUTH_SECRET は .env（600）にしかなく、dev.db のバックアップ
 * には含まれないので、**DBのコピーが1つ漏れただけでは復号できない**のが狙い。
 * （アプリ自身は平文を使う必要があるため、同一サーバー上で .env と DB の両方を読める相手に
 *   対しては防御にならない。守れるのは「DBのコピーだけが出ていく」経路。）
 *
 * 注意: AUTH_SECRET を変更すると復号できなくなり、メール通知は無効になる（例外は投げず、
 * 警告をログに出して通知をスキップする既存の挙動に合わせる）。その場合は設定画面で
 * アプリパスワードを入れ直すこと。
 */

const PREFIX = 'enc:v1:';
/** 鍵導出のドメイン分離用。AUTH_SECRET を他の用途と共用しても衝突しないようにする。 */
const SALT = 'mice-mgmt/appsetting-secret/v1';

let cachedKey: Buffer | null = null;

function getKey(): Buffer | null {
  if (cachedKey) return cachedKey;
  const secret = process.env.AUTH_SECRET;
  if (!secret) return null;
  // scrypt は同期版で十分（プロセスごとに1回しか走らない）。
  cachedKey = crypto.scryptSync(secret, SALT, 32);
  return cachedKey;
}

/** 保存済みの値が暗号化済みかどうか。 */
export function isEncrypted(stored: string): boolean {
  return stored.startsWith(PREFIX);
}

/**
 * 平文を暗号化して保存用の文字列にする。
 * 鍵が用意できない場合（AUTH_SECRET 未設定）は平文のまま返す。本番では Auth.js 自体が
 * AUTH_SECRET を要求するので起こらないが、ここで例外を投げて設定保存を壊したくない。
 */
export function encryptSecret(plain: string): string {
  const key = getKey();
  if (!key) {
    console.warn('[secret-box] AUTH_SECRET is not set — storing the value unencrypted');
    return plain;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, ct]).toString('base64');
}

/**
 * 保存値から平文を取り出す。
 * - 接頭辞が無ければ旧来の平文とみなしてそのまま返す（移行中の互換のため）
 * - 復号に失敗したら null（＝設定なし扱い。呼び出し側は通知をスキップする）
 */
export function decryptSecret(stored: string): string | null {
  if (!isEncrypted(stored)) return stored; // 旧形式（平文）
  const key = getKey();
  if (!key) {
    console.warn('[secret-box] AUTH_SECRET is not set — cannot decrypt stored secret');
    return null;
  }
  try {
    const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ct = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    // AUTH_SECRET を入れ替えた場合はここに来る。値そのものはログに出さない。
    console.error('[secret-box] failed to decrypt a stored secret (AUTH_SECRET changed?)');
    return null;
  }
}
