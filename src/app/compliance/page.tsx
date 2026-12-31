'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import PageHeader from '@/components/PageHeader';
import { formatDate, todayString } from '@/lib/date-utils';
import { useLanguage } from '@/components/LanguageContext';

// canManage: 使用実績を記録できるか（閲覧できる＝記録できる、で実質つねに true）。
// canEdit  : 承認書レコード自体を変更・削除できるか。担当者未設定の承認書は admin のみ
//            なので canManage とは一致しない。編集・削除ボタンはこちらで出し分ける。
interface Approval { id: number; approvalNumber: string; title: string; allowedCount: number; startDate: string | null; endDate: string | null; note: string | null; canManage: boolean; canEdit: boolean; _count: { usages: number }; }

export default function CompliancePage() {
  const { t } = useLanguage();
  // 承認書の新規作成・削除はAPI側で管理者限定のため、一般ユーザーには操作UI自体を出さない
  // （出すと押せるのに403になる）。使用実績の記録は詳細ページ側で全ユーザーが行える。
  const { data: session } = useSession();
  const isAdmin = (session?.user as any)?.role === 'admin';
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const emptyForm = { approvalNumber: '', title: '', allowedCount: 1, startDate: todayString(), endDate: '', note: '' };
  const [form, setForm] = useState(emptyForm);

  const fetchApprovals = async () => {
    const data = await fetch('/api/compliance').then(r => r.json());
    setApprovals(Array.isArray(data) ? data : []);
  };
  useEffect(() => { fetchApprovals(); }, []);

  const closeForm = () => { setShowForm(false); setEditId(null); setForm(emptyForm); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const payload = { ...form, allowedCount: Number(form.allowedCount), startDate: form.startDate || null, endDate: form.endDate || null, note: form.note || null };
    const res = await fetch(editId === null ? '/api/compliance' : `/api/compliance/${editId}`, {
      method: editId === null ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || t('common.processing'));
      return;
    }
    closeForm();
    fetchApprovals();
  };

  const handleEdit = (a: Approval) => {
    setEditId(a.id);
    setForm({
      approvalNumber: a.approvalNumber,
      title: a.title,
      allowedCount: a.allowedCount,
      startDate: a.startDate ? a.startDate.slice(0, 10) : '',
      endDate: a.endDate ? a.endDate.slice(0, 10) : '',
      note: a.note ?? '',
    });
    setShowForm(true);
  };

  const handleDelete = async (a: Approval) => {
    // 使用実績ごと消えるため、件数を示したうえで確認する
    const warn = a._count.usages > 0 ? `\n\n${t('compliance.deleteWarning')}: ${a._count.usages}` : '';
    if (!confirm(`${a.approvalNumber}\n${t('common.confirmDelete')}${warn}`)) return;
    setError('');
    const res = await fetch(`/api/compliance/${a.id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || t('common.processing'));
      return;
    }
    fetchApprovals();
  };

  return (
    <div>
      <PageHeader title={t('compliance.title')} description={t('compliance.description')} action={isAdmin ? <button onClick={() => { if (showForm) { closeForm(); } else { setEditId(null); setForm(emptyForm); setShowForm(true); } }} className="px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 text-sm">{t('compliance.new')}</button> : undefined} />

      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

      {/* 新規作成は admin のみ。編集はこの承認書を変更できるユーザー（admin か担当者）。 */}
      {showForm && (isAdmin || editId !== null) && (
        <form onSubmit={handleSubmit} className="bg-white p-4 rounded-lg shadow mb-6 grid grid-cols-2 gap-4">
          <div><label className="block text-sm font-medium mb-1">{t('compliance.approvalNumber')} *</label><input value={form.approvalNumber} onChange={e => setForm({...form, approvalNumber: e.target.value})} required className="w-full border rounded-lg px-3 py-2 text-sm" /></div>
          <div><label className="block text-sm font-medium mb-1">{t('compliance.experimentTitle')} *</label><input value={form.title} onChange={e => setForm({...form, title: e.target.value})} required className="w-full border rounded-lg px-3 py-2 text-sm" /></div>
          <div><label className="block text-sm font-medium mb-1">{t('compliance.allowedCount')} *</label><input type="number" min={1} value={form.allowedCount} onChange={e => setForm({...form, allowedCount: Number(e.target.value)})} required className="w-full border rounded-lg px-3 py-2 text-sm" /></div>
          <div><label className="block text-sm font-medium mb-1">{t('compliance.startDate')}</label><input type="date" value={form.startDate} onChange={e => setForm({...form, startDate: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" /></div>
          <div><label className="block text-sm font-medium mb-1">{t('compliance.endDate')}</label><input type="date" value={form.endDate} onChange={e => setForm({...form, endDate: e.target.value})} className="w-full border rounded-lg px-3 py-2 text-sm" /></div>
          <div className="col-span-2 flex gap-2"><button type="submit" className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm">{t('common.save')}</button><button type="button" onClick={closeForm} className="px-4 py-2 bg-gray-200 rounded-lg text-sm">{t('common.cancel')}</button></div>
        </form>
      )}
      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium whitespace-nowrap">{t('compliance.approvalNumber')}</th>
                <th className="text-left px-4 py-3 font-medium whitespace-nowrap">{t('compliance.experimentTitle')}</th>
                <th className="text-left px-4 py-3 font-medium whitespace-nowrap">{t('compliance.period')}</th>
                <th className="text-left px-4 py-3 font-medium whitespace-nowrap">{t('compliance.usage')}</th>
                <th className="text-left px-4 py-3 font-medium whitespace-nowrap">{t('common.status')}</th>
                <th className="text-left px-4 py-3 font-medium whitespace-nowrap">{t('strains.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {approvals.map(a => {
                const ratio = a._count.usages / a.allowedCount;
                const barColor = ratio >= 1 ? 'bg-red-500' : ratio >= 0.8 ? 'bg-yellow-500' : 'bg-green-500';
                return (
                  <tr key={a.id} className="border-b hover:bg-slate-50 cursor-pointer" onClick={() => window.location.href = `/compliance/${a.id}`}>
                    <td className="px-4 py-3 whitespace-nowrap font-medium">{a.approvalNumber}</td>
                    <td className="px-4 py-3">{a.title}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-500">{formatDate(a.startDate)} ~ {formatDate(a.endDate)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <div className="w-20 bg-gray-200 rounded-full h-2">
                          <div className={`h-2 rounded-full ${barColor}`} style={{ width: `${Math.min(ratio * 100, 100)}%` }} />
                        </div>
                        <span className="font-medium">{a._count.usages} / {a.allowedCount}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {ratio >= 1 && <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700">{t('compliance.exceeded')}</span>}
                      {ratio >= 0.8 && ratio < 1 && <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-700">{t('compliance.remaining')}</span>}
                      {ratio < 0.8 && <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">OK</span>}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {a.canEdit ? (
                        <div className="flex gap-2">
                          <button onClick={e => { e.stopPropagation(); handleEdit(a); }} className="text-indigo-600 hover:underline text-sm">{t('common.edit')}</button>
                          <button onClick={e => { e.stopPropagation(); handleDelete(a); }} className="text-red-600 hover:underline text-sm">{t('common.delete')}</button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {approvals.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">{t('compliance.noApprovals')}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
