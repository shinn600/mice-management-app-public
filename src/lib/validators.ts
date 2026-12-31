import { z } from 'zod';

// パスワードポリシー。ログイン試行のレート制限・アカウントロックがまだ無い以上
// （レポート H4 / M3）、長さが事実上の唯一の防御線になるため最低12文字とする。
export const PASSWORD_MIN_LENGTH = 12;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `パスワードは${PASSWORD_MIN_LENGTH}文字以上で設定してください`)
  // bcrypt は72バイトを超える入力を黙って切り捨てる。切り捨てられた分は検証されないため、
  // 長いパスフレーズを設定したつもりで実際の強度が頭打ちになる事故を防ぐ目的で明示的に弾く。
  .refine(
    (v) => new TextEncoder().encode(v).length <= 72,
    'パスワードは72バイト以内で設定してください（日本語を含む場合は文字数が少なくなります）',
  );

export const strainCreateSchema = z.object({
  name: z.string().min(1, '系統名は必須です'),
  geneticBackground: z.string().min(1, '遺伝子背景は必須です'),
  modificationType: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'カラーコードの形式が正しくありません').optional(),
});

export const strainUpdateSchema = strainCreateSchema.partial();

// ID項目は正の整数に限る。0 や負数・小数を受けると、アクセス判定を通り抜けたあと
// 外部キー違反で 500 になる（400 で止めるべき入力）。
export const mouseCreateSchema = z.object({
  mouseCode: z.string().min(1, 'マウスIDは必須です'),
  sex: z.enum(['M', 'F'], { error: '性別を選択してください' }),
  birthDate: z.string().optional().nullable(),
  strainId: z.number({ error: '系統を選択してください' }).int().positive(),
  substrainId: z.number().int().positive().optional().nullable(),
  fatherId: z.number().int().positive().optional().nullable(),
  motherId: z.number().int().positive().optional().nullable(),
  status: z.enum(['alive', 'dead', 'processed']).default('alive'),
  identificationMethod: z.string().optional().nullable(),
  identificationNote: z.string().optional().nullable(),
  cageId: z.number().int().positive().optional().nullable(),
  note: z.string().optional().nullable(),
});

export const genotypingCreateSchema = z.object({
  mouseId: z.number({ error: 'マウスIDは必須です' }).int().positive(),
  targetGene: z.string().min(1, '対象遺伝子は必須です'),
  pcrResult: z.enum(['wt/wt', 'wt/mut', 'mut/mut'], { error: 'PCR結果を選択してください' }),
  testedDate: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
});

export const matingPairCreateSchema = z.object({
  maleId: z.number({ error: 'オスを選択してください' }).int().positive(),
  femaleId: z.number({ error: 'メスを選択してください' }).int().positive(),
  startDate: z.string().min(1, '交配開始日は必須です'),
  cageId: z.number().int().positive().optional().nullable(),
  note: z.string().optional().nullable(),
});

export const plugCheckCreateSchema = z.object({
  checkDate: z.string().min(1, '確認日は必須です'),
  plugFound: z.boolean(),
  note: z.string().optional().nullable(),
});

export const litterCreateSchema = z.object({
  birthDate: z.string().min(1, '出生日は必須です'),
  pupCount: z.number().int().min(1, '頭数は1以上で入力してください'),
  note: z.string().optional().nullable(),
});

export const weaningSchema = z.object({
  weaningDate: z.string().min(1, '離乳日は必須です'),
  pups: z.array(z.object({
    sex: z.enum(['M', 'F'], { error: '性別を選択してください' }),
  })).min(1, '少なくとも1匹は必要です'),
  strainId: z.number().int().positive().optional(),
  substrainId: z.number().int().positive().optional().nullable(),
});

export const cageCreateSchema = z.object({
  cageCode: z.string().min(1, 'ケージコードは必須です'),
  maxCapacity: z.number().int().min(1, '最大収容数は1以上で入力してください').default(5),
  rackId: z.number().int().positive().optional().nullable(),
  shelfNumber: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
});

export const rackCreateSchema = z.object({
  name: z.string().min(1, 'ラック名は必須です'),
  location: z.string().optional().nullable(),
});

// 更新スキーマ。PUT で受け取ったボディをそのまま Prisma の data に渡すと、スキーマ上の
// 任意のフィールドに加えて **リレーションのネスト書き込み**（mice: { connect: ... } など）まで
// 通ってしまい、アクセス権のないマウスを自分のケージへ移動できる。許可する項目を明示する。
// .partial() は .default() を外さない。cageCreateSchema の maxCapacity は .default(5) なので、
// そのまま部分更新に使うと maxCapacity を含まないリクエストが**収容数を勝手に5へ戻す**。
// 更新では既定値を持たない形に上書きする。
export const cageUpdateSchema = cageCreateSchema.partial().extend({
  maxCapacity: z.number().int().min(1, '最大収容数は1以上で入力してください').optional(),
});
export const rackUpdateSchema = rackCreateSchema.partial();

export const experimentApprovalCreateSchema = z.object({
  approvalNumber: z.string().min(1, '承認番号は必須です'),
  title: z.string().min(1, '実験タイトルは必須です'),
  allowedCount: z.number().int().min(1, '使用可能頭数は1以上で入力してください'),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
});

export const boardPostCreateSchema = z.object({
  title: z.string().min(1, '件名は必須です'),
  body: z.string().min(1, '本文は必須です'),
  category: z.enum(['request', 'bug', 'announcement']).default('request'),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
});

export const boardPostUpdateSchema = z.object({
  title: z.string().min(1).optional(),
  body: z.string().min(1).optional(),
  category: z.enum(['request', 'bug', 'announcement']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  status: z.enum(['open', 'in_progress', 'resolved', 'rejected']).optional(),
  pinned: z.boolean().optional(),
});

export const boardCommentCreateSchema = z.object({
  body: z.string().min(1, 'コメントは必須です'),
  statusChange: z.enum(['open', 'in_progress', 'resolved', 'rejected']).optional().nullable(),
});

/**
 * 表示名(User.name)を保存用に正規化する。
 * User.name は一意制約付きなので、前後の空白や空文字をそのまま入れると
 * 「見た目は同じなのに別物」「空文字が2人目で衝突する」といった事故になる。
 * 空白のみ・空文字は「未設定」とみなして null にする。
 */
export function normalizeDisplayName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}
