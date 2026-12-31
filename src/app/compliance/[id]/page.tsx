'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import PageHeader from '@/components/PageHeader';
import { formatDate, todayString } from '@/lib/date-utils';
import { useLanguage } from '@/components/LanguageContext';
import { mouseUrl } from '@/lib/utils';

export default function ComplianceDetailPage() {
  const { t } = useLanguage();
  const { id } = useParams();
  // 担当者の割り当ては admin のみ。
  // approval.canManage … 使用実績を記録できるか（担当者未設定＝全員可）。下の追加ボタン用。
  // approval.canEdit   … 承認書レコード自体を変更・削除できるか（担当者未設定＝admin のみ）。
  // この画面に編集・削除ボタンは無いので canEdit は使っていないが、一覧側では出し分けている。
  const { data: session } = useSession();
  const isAdmin = (session?.user as any)?.role === 'admin';
  const [approval, setApproval] = useState<any>(null);
  const [mice, setMice] = useState<any[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ mouseId: '', usageDate: todayString(), purpose: '', note: '' });
  const [allUsers, setAllUsers] = useState<any[]>([]);
  const [editingOwners, setEditingOwners] = useState(false);
  const [ownerDraft, setOwnerDraft] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [forbidden, setForbidden] = useState(false);

  const fetchApproval = async () => {
    const res = await fetch(`/api/compliance/${id}`);
    if (res.ok) {
      setApproval(await res.json());
      setForbidden(false);
    } else if (res.status === 403) {
      // 担当者でないユーザーがURL直打ちで開いた場合
      setForbidden(true);
    }
  };

  useEffect(() => {
    fetchApproval();
    fetch('/api/mice?status=alive').then(r => r.json()).then(setMice);
  }, [id]);

  useEffect(() => {
    if (isAdmin) {
      fetch('/api/users').then(r => r.json()).then(d => { if (Array.isArray(d)) setAllUsers(d); });
    }
  }, [isAdmin]);

  const startEditOwners = () => {
    setOwnerDraft((approval?.owners ?? []).map((u: any) => u.id));
    setEditingOwners(true);
  };

  const saveOwners = async () => {
    setError('');
    const res = await fetch(`/api/compliance/${id}/owners`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userIds: ownerDraft }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || t('common.processing'));
      return;
    }
    setEditingOwners(false);
    fetchApproval();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const res = await fetch(`/api/compliance/${id}/usages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mouseId: Number(form.mouseId), usageDate: form.usageDate, purpose: form.purpose || null, note: form.note || null }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || t('common.processing'));
      return;
    }
    setForm({ mouseId: '', usageDate: todayString(), purpose: '', note: '' }); setShowForm(false); fetchApproval();
  };

  if (forbidden) return <div className="p-8 text-center text-slate-500">{t('compliance.noAccess')}</div>;
  if (!approval) return <div className="p-8 text-center text-slate-400">{t('common.loading')}</div>;

  const totalUsages = approval.totalUsages ?? approval.usages.length;
  const ratio = totalUsages / approval.allowedCount;

  return (
    <div>
      <PageHeader title={`承認: ${approval.approvalNumber}`} description={approval.title} />
      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <div className="bg-white p-6 rounded-lg shadow mb-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="flex-1 bg-gray-200 rounded-full h-3">
                <div className={`h-3 rounded-full ${ratio >= 1 ? 'bg-red-500' : ratio >= 0.8 ? 'bg-yellow-500' : 'bg-green-500'}`} style={{ width: `${Math.min(ratio * 100, 100)}%` }} />
              </div>
              <span className="text-lg font-bold">{totalUsages} / {approval.allowedCount}</span>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-slate-500">開始日</dt><dd>{formatDate(approval.startDate)}</dd></div>
              <div><dt className="text-slate-500">終了日</dt><dd>{formatDate(approval.endDate)}</dd></div>
            </dl>
          </div>
          <div className="bg-white p-6 rounded-lg shadow">
            <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-semibold">{t('compliance.usageRecords')}</h2>
                <span className="text-xs text-slate-400">※ アカウントに紐づいたマウスのみ名前が表示されます</span>
              </div>
              {approval.canManage && (
                <button onClick={() => setShowForm(!showForm)} className="text-sm text-indigo-600 hover:underline">{t('compliance.addUsage')}</button>
              )}
            </div>
            {approval.canManage && showForm && (
              <form onSubmit={handleSubmit} className="mb-4 p-3 bg-slate-50 rounded-lg grid grid-cols-2 gap-3">
                <div><label className="block text-xs font-medium mb-1">{t('compliance.mouse')} *</label><select value={form.mouseId} onChange={e => setForm({...form, mouseId: e.target.value})} required className="w-full border rounded px-2 py-1.5 text-sm"><option value="">{t('common.select')}</option>{mice.map((m: any) => <option key={m.id} value={m.id}>{m.mouseCode}</option>)}</select></div>
                <div><label className="block text-xs font-medium mb-1">{t('compliance.usageDate')} *</label><input type="date" value={form.usageDate} onChange={e => setForm({...form, usageDate: e.target.value})} required className="w-full border rounded px-2 py-1.5 text-sm" /></div>
                <div><label className="block text-xs font-medium mb-1">{t('compliance.purpose')}</label><input value={form.purpose} onChange={e => setForm({...form, purpose: e.target.value})} className="w-full border rounded px-2 py-1.5 text-sm" /></div>
                <div className="flex items-end"><button type="submit" className="px-3 py-1.5 bg-indigo-600 text-white rounded text-sm">{t('common.add')}</button></div>
              </form>
            )}
            <table className="w-full text-sm">
              <thead className="bg-slate-50"><tr><th className="text-left px-3 py-2">{t('compliance.mouse')}</th><th className="text-left px-3 py-2">系統</th><th className="text-left px-3 py-2">{t('compliance.usageDate')}</th><th className="text-left px-3 py-2">{t('compliance.purpose')}</th></tr></thead>
              <tbody>
                {approval.usages.map((u: any) => (
                  <tr key={u.id} className="border-t">
                    <td className="px-3 py-2"><Link href={mouseUrl(u.mouse.mouseCode)} className="text-indigo-600 hover:underline">{u.mouse.mouseCode}</Link></td>
                    <td className="px-3 py-2">{u.mouse.strain.name}</td>
                    <td className="px-3 py-2">{formatDate(u.usageDate)}</td>
                    <td className="px-3 py-2">{u.purpose || '-'}</td>
                  </tr>
                ))}
                {approval.usages.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-400">{t('compliance.noRecords')}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <div className="bg-white p-6 rounded-lg shadow">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold">{t('compliance.owners')}</h2>
              {isAdmin && !editingOwners && (
                <button onClick={startEditOwners} className="text-sm text-indigo-600 hover:underline">{t('common.edit')}</button>
              )}
            </div>

            {!editingOwners ? (
              <div className="flex flex-wrap gap-2">
                {(approval.owners ?? []).length === 0 ? (
                  <span className="text-sm text-slate-400">{t('common.unassigned')}</span>
                ) : (
                  approval.owners.map((u: any) => (
                    <span key={u.id} className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">
                      {u.name || u.username}
                    </span>
                  ))
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {allUsers.map((u: any) => (
                  <label key={u.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ownerDraft.includes(u.id)}
                      onChange={e => setOwnerDraft(prev => e.target.checked ? [...prev, u.id] : prev.filter(x => x !== u.id))}
                      className="rounded"
                    />
                    {u.name || u.username}
                  </label>
                ))}
                <div className="flex gap-2 pt-2">
                  <button onClick={saveOwners} className="px-3 py-1.5 bg-indigo-600 text-white rounded text-sm">{t('common.save')}</button>
                  <button onClick={() => setEditingOwners(false)} className="px-3 py-1.5 bg-gray-200 rounded text-sm">{t('common.cancel')}</button>
                </div>
              </div>
            )}

            <p className="text-xs text-slate-400 mt-3">{t('compliance.ownersHint')}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
