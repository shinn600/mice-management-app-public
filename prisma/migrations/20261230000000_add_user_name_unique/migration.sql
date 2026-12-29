-- User.name に一意制約を追加する。
--
-- 追加のみで、既存の行には一切触れない（UPDATE も DELETE もテーブル再作成も無い）。
-- SQLite では NULL 同士は重複とみなされないため、表示名が未設定のユーザーが複数いても通る。
-- 適用前に本番・ローカルの両方で重複する表示名が0件であることを確認済み。
-- 重複が1件でもあるとこの CREATE UNIQUE INDEX は失敗し、migrate deploy がそこで止まる。
CREATE UNIQUE INDEX "User_name_key" ON "User"("name");
