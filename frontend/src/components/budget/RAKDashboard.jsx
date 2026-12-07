import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useFiscalYear } from '../../hooks/useFiscalYear';
import { UploadCloud, FileSpreadsheet, FileText, AlertCircle, CheckCircle2, Loader2, Info, CheckCircle, Search, Trash2, Printer, Pencil, RefreshCw, X } from 'lucide-react';
import { exportDpaToExcel, exportDpaToPdf } from '../../utils/dpaExport';
import { buildPermendagriLookup, computePermendagriTotals } from '../../utils/permendagriLookup';
import RAKUploadModal from './RAKUploadModal';
import DpaMasterUploadModal from './DpaMasterUploadModal';
import PermendagriDpaTree from './PermendagriDpaTree';

export default function RAKDashboard() {
  const { user } = useAuth();
  const { activeYear, isAuditLocked } = useFiscalYear();
  const [activeRka, setActiveRka] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [dpaAccounts, setDpaAccounts] = useState([]);
  const [permendagriDpa, setPermendagriDpa] = useState(null);
  const [activeTab, setActiveTab] = useState('rak'); // 'rak' | 'dpa'
  const [dpaSearch, setDpaSearch] = useState('');
  const [showRakModal, setShowRakModal] = useState(false);
  const [showDpaModal, setShowDpaModal] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth() + 1); // 1-12
  const [editingRak, setEditingRak] = useState(null);
  const [isSyncingRak, setIsSyncingRak] = useState(false);

  const handleSyncRakWithDpa = async () => {
    if (!accounts.length) return;
    const dpaMap = new Map();
    if (permendagriDpa?.program) {
      for (const prog of permendagriDpa.program) {
        for (const keg of prog.kegiatan || []) {
          for (const sub of keg.sub_kegiatan || []) {
            for (const rek of sub.rekening || []) {
              const code = (rek.kode || '').trim();
              if (code) dpaMap.set(code, { uraian: rek.uraian || '', pagu: Number(rek.jumlah) || 0 });
            }
          }
        }
      }
    }
    for (const d of dpaAccounts) {
      const code = (d.kode_rekening || '').trim();
      if (code && !dpaMap.has(code)) {
        dpaMap.set(code, { uraian: d.uraian_rekening || '', pagu: Number(d.pagu_dpa) || 0 });
      }
    }
    if (dpaMap.size === 0) {
      alert('Data DPA masih kosong. Silakan upload Master DPA terlebih dahulu.');
      return;
    }
    setIsSyncingRak(true);
    let updatedCount = 0;
    try {
      const nextAccounts = [...accounts];
      for (let i = 0; i < nextAccounts.length; i++) {
        const acc = nextAccounts[i];
        const match = dpaMap.get((acc.kode_rekening || '').trim());
        if (match && (acc.anggaran_tahun !== match.pagu || (match.uraian && acc.uraian !== match.uraian))) {
          const res = await fetch(`/api/rak/accounts/${acc.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              uraian: match.uraian || acc.uraian,
              anggaran_tahun: match.pagu,
            }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data?.account) nextAccounts[i] = { ...acc, ...data.account };
            updatedCount++;
          }
        }
      }
      setAccounts(nextAccounts);
      alert(`Sinkronisasi selesai: ${updatedCount} rekening RAK diperbarui sesuai Master DPA.`);
    } catch (err) {
      alert('Gagal sinkronisasi RAK dengan DPA: ' + err.message);
    } finally {
      setIsSyncingRak(false);
    }
  };

  const handleSaveRakEdit = async (e) => {
    e.preventDefault();
    if (!editingRak) return;
    try {
      const res = await fetch(`/api/rak/accounts/${editingRak.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kode_rekening: editingRak.kode_rekening,
          uraian: editingRak.uraian,
          anggaran_tahun: Number(editingRak.anggaran_tahun) || 0,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setAccounts((prev) => prev.map((a) => (a.id === editingRak.id ? { ...a, ...data.account } : a)));
      setEditingRak(null);
    } catch (err) {
      alert('Gagal menyimpan perubahan RAK: ' + err.message);
    }
  };

  const handleDeleteRak = async (acc) => {
    if (!confirm(`Hapus rekening RAK "${acc.kode_rekening} - ${acc.uraian}"?`)) return;
    try {
      const res = await fetch(`/api/rak/accounts/${acc.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await res.text());
      setAccounts((prev) => prev.filter((a) => a.id !== acc.id));
    } catch (err) {
      alert('Gagal menghapus rekening RAK: ' + err.message);
    }
  };

  const permLookup = useMemo(() => buildPermendagriLookup(permendagriDpa), [permendagriDpa]);
  const permTotals = useMemo(() => computePermendagriTotals(permendagriDpa), [permendagriDpa]);
  const hasPermDpa = Boolean(permendagriDpa && Array.isArray(permendagriDpa.program) && permendagriDpa.program.length > 0);
  const displayedDpaTotal = hasPermDpa
    ? permTotals.totalPagu
    : dpaAccounts.reduce((s, a) => s + (Number(a.pagu_dpa) || 0), 0);
  const displayedDpaRekCount = hasPermDpa ? permTotals.totalRekening : dpaAccounts.length;

  const idSatker = user?.idSatker || '67081';

  const fetchRAK = async () => {
    setIsLoading(true);
    try {
      const year = activeYear;
      const [rakRes, dpaRes, permRes] = await Promise.all([
        fetch(`/api/rak/accounts?satker_id=${idSatker}&tahun=${year}`),
        fetch(`/api/dpa/accounts?satker_id=${idSatker}&tahun=${year}`),
        fetch(`/api/settings/master_dpa_permendagri_${idSatker}_${year}`)
      ]);
      if (rakRes.ok) {
        const data = await rakRes.json();
        if (data.has_rka) {
          setActiveRka(data.rka_doc);
          setAccounts(data.accounts || []);
        } else {
          setActiveRka(null);
          setAccounts([]);
        }
      }
      if (dpaRes.ok) {
        const dpaData = await dpaRes.json();
        setDpaAccounts(dpaData.accounts || []);
      }
      if (permRes.ok) {
        const permSetting = await permRes.json();
        if (permSetting?.value) {
          try {
            const parsedPerm = JSON.parse(permSetting.value);
            setPermendagriDpa(Array.isArray(parsedPerm?.program) ? parsedPerm : null);
          } catch {
            setPermendagriDpa(null);
          }
        } else {
          setPermendagriDpa(null);
        }
      }
    } catch (err) {
      console.error('Failed to fetch RAK/DPA:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (user) {
      fetchRAK();
    }
  }, [user, activeYear]);

  const filteredDpa = dpaAccounts.filter(acc =>
    !dpaSearch ||
    (acc.kode_rekening || '').toLowerCase().includes(dpaSearch.toLowerCase()) ||
    (acc.uraian_rekening || '').toLowerCase().includes(dpaSearch.toLowerCase())
  );

  return (
    <div className="p-4 sm:p-8 w-full max-w-7xl mx-auto space-y-6 animate-fade-in">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Dashboard Master Anggaran (DPA & RAK)</h1>
          <p className="text-sm text-slate-500 mt-1">
            Pusat data DPA 1 tahun anggaran dan Rencana Anggaran Kas (RAK) untuk Satker {user?.department || idSatker}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isAuditLocked}
            onClick={() => setShowDpaModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            Upload DPA (Parsial / Induk PDF)
          </button>
          <button
            type="button"
            disabled={isAuditLocked}
            onClick={() => setShowRakModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 border border-slate-200 text-xs font-bold shadow-sm transition-all cursor-pointer"
          >
            <UploadCloud className="w-4 h-4 text-indigo-600" />
            Upload Master RAK (PDF/Excel)
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('rak')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'rak' ? 'bg-indigo-600 text-white shadow-xs' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Master RAK ({accounts.length} Rekening)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('dpa')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'dpa' ? 'bg-indigo-600 text-white shadow-xs' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          Master DPA Induk ({displayedDpaRekCount} Rekening)
        </button>
      </div>

      {activeTab === 'dpa' ? (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-slate-50/50">
            <div>
              <h3 className="text-sm font-bold text-slate-800">
                {permendagriDpa ? 'Struktur DPA-SKPD (Permendagri 77/2020)' : 'Daftar Rekening DPA Induk (1 Tahun Anggaran)'}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Total Pagu DPA: <b className="text-indigo-700">Rp {displayedDpaTotal.toLocaleString('id-ID')}</b>
                {(hasPermDpa ? permTotals.totalSubKegiatan : permendagriDpa?.total_formulir_sub_kegiatan) ? (
                  <span className="ml-2 text-slate-400">• {hasPermDpa ? permTotals.totalSubKegiatan : permendagriDpa.total_formulir_sub_kegiatan} Sub Kegiatan</span>
                ) : null}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
              {(permendagriDpa || dpaAccounts.length > 0) && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await exportDpaToPdf({
                          permendagriDpa,
                          dpaAccounts,
                          satkerName: user?.department || idSatker,
                          tahun: activeYear,
                        });
                      } catch (err) {
                        alert(err.message || 'Gagal mencetak PDF DPA');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition-colors cursor-pointer"
                    title="Cetak / Unduh Master DPA dalam format PDF"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Cetak PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        exportDpaToExcel({
                          permendagriDpa,
                          dpaAccounts,
                          satkerName: user?.department || idSatker,
                          tahun: activeYear,
                        });
                      } catch (err) {
                        alert(err.message || 'Gagal mengekspor Excel DPA');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-semibold transition-colors cursor-pointer"
                    title="Unduh Master DPA dalam format Excel (.xlsx)"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Export Excel</span>
                  </button>
                </>
              )}
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={dpaSearch}
                  onChange={(e) => setDpaSearch(e.target.value)}
                  placeholder="Cari kode atau uraian..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl bg-white"
                />
              </div>
            </div>
          </div>
          {permendagriDpa ? (
            <PermendagriDpaTree
              data={permendagriDpa}
              search={dpaSearch}
              onUpdateData={async (updatedDpa) => {
                setPermendagriDpa(updatedDpa);
                try {
                  const targetSatker = user?.idSatker || '67081';
                  const targetYear = activeYear || new Date().getFullYear();
                  const res = await fetch('/api/settings', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      key: `master_dpa_permendagri_${targetSatker}_${targetYear}`,
                      value: JSON.stringify(updatedDpa),
                    }),
                  });
                  if (!res.ok) throw new Error(await res.text());
                } catch (err) {
                  console.error('Gagal menyimpan perubahan DPA:', err);
                  alert('Gagal menyimpan perubahan DPA ke server.');
                }
              }}
            />
          ) : filteredDpa.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Belum ada data Master DPA. Klik <b>Upload DPA Keseluruhan (PDF)</b> di atas untuk mengimpor DPA 1 tahun anggaran.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="px-4 py-3">Kode Rekening</th>
                    <th className="px-4 py-3">Uraian Rekening</th>
                    <th className="px-4 py-3 text-right">Pagu DPA</th>
                    <th className="px-4 py-3 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredDpa.map((acc, i) => (
                    <tr key={acc.id || i} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 font-mono font-semibold text-indigo-700 whitespace-nowrap">
                        {acc.kode_rekening || <span className="text-rose-500 italic">(Kode Kosong)</span>}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        <div>{acc.uraian_rekening || <span className="text-rose-500 italic">(Uraian Kosong)</span>}</div>
                        {(acc.items?.length > 0 || acc.file_name) && (
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {acc.items?.length || 0} item rincian{acc.file_name ? ` · Info file: ${acc.file_name}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-slate-800 whitespace-nowrap">
                        Rp {Number(acc.pagu_dpa || 0).toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {acc.id && (
                          <button
                            type="button"
                            onClick={async () => {
                              if (!confirm(`Hapus rekening "${acc.kode_rekening || '(Kode Kosong)'}" dari Bank/Master DPA Satker?`)) return;
                              try {
                                const res = await fetch(`/api/dpa/accounts/${acc.id}`, { method: 'DELETE' });
                                if (res.ok) {
                                  setDpaAccounts(prev => prev.filter(item => item.id !== acc.id));
                                }
                              } catch (err) {
                                alert('Gagal menghapus rekening: ' + err.message);
                              }
                            }}
                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors"
                            title="Hapus rekening ini dari Bank/Master DPA"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {activeTab === 'rak' && (isLoading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center flex flex-col items-center">
          <Loader2 className="w-8 h-8 animate-spin text-indigo-500 mb-4" />
          <p className="text-slate-500 font-medium">Memuat data anggaran...</p>
        </div>
      ) : !activeRka ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center flex flex-col items-center">
          <div className="w-16 h-16 bg-slate-50 rounded-2xl flex items-center justify-center mb-4">
            <FileSpreadsheet className="w-8 h-8 text-slate-400" />
          </div>
          <h3 className="text-lg font-bold text-slate-800 mb-2">Belum Ada Master RAK Aktif</h3>
          <p className="text-slate-500 max-w-md mb-6">
            Data Rencana Anggaran Kas (RAK) masih kosong. Distribusi RAK sekarang dilakukan secara otomatis dan interaktif oleh PPK pada <b>Tahap 2 (Upload DPA)</b> saat persiapan paket pengadaan.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Info Card */}
          <div className="bg-gradient-to-br from-indigo-500 to-indigo-700 rounded-2xl p-6 text-white shadow-md relative overflow-hidden">
            <div className="absolute top-0 right-0 -mt-4 -mr-4 w-32 h-32 bg-white/10 rounded-full blur-2xl"></div>
            <div className="relative z-10 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-400 border border-emerald-300 text-emerald-950 flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider shadow-sm">
                    <CheckCircle className="w-3 h-3" />
                    TERVALIDASI
                  </span>
                  <span className="text-indigo-100 text-xs font-semibold">Tahun {activeRka.tahun_anggaran}</span>
                  {activeRka.nama_skpd && (
                    <span className="text-indigo-100 text-xs px-2 border-l border-indigo-400/50">{activeRka.nama_skpd}</span>
                  )}
                </div>
                <h2 className="text-xl font-bold mb-1 truncate max-w-2xl">Dokumen Master RAK</h2>
                <p className="text-indigo-100 text-sm flex items-center gap-1.5 mt-2">
                  <Info className="w-4 h-4 text-indigo-300" />
                  Menjadi acuan ketersediaan anggaran untuk {accounts.length} kode rekening
                </p>
              </div>
              <div className="text-right flex flex-col items-end gap-2">
                <div>
                  <div className="text-indigo-100 text-xs mb-1 uppercase tracking-wider font-semibold">Total Pagu Pengadaan</div>
                  <div className="text-3xl font-extrabold tracking-tight">
                    Rp {(activeRka.nilai_anggaran || accounts.reduce((acc, curr) => acc + curr.anggaran_tahun, 0)).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleSyncRakWithDpa}
                  disabled={isSyncingRak}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold border border-white/25 transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingRak ? 'animate-spin' : ''}`} />
                  <span>{isSyncingRak ? 'Menyinkronkan...' : 'Sinkronkan dengan DPA'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Table */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-slate-50/50">
              <div>
                <h3 className="text-sm font-bold text-slate-800">Buku Kas & Anggaran Tersedia</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">Sistem SIPD: Anggaran tersedia otomatis berakumulasi dari RAK bulan sebelumnya yang belum direalisasikan.</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-slate-600 uppercase tracking-wider">Simulasi Bulan Berjalan:</span>
                <select 
                  value={currentMonth}
                  onChange={(e) => setCurrentMonth(parseInt(e.target.value))}
                  className="text-sm border-2 border-indigo-200 rounded-xl px-4 py-2 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 bg-white font-extrabold text-indigo-800 outline-none shadow-sm cursor-pointer transition-all hover:border-indigo-300"
                >
                  {['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'].map((m, i) => (
                    <option key={i+1} value={i+1}>{m}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="px-4 py-3 sticky left-0 bg-slate-50 z-10 w-80 border-r border-slate-200 shadow-[1px_0_0_0_#e2e8f0]">Kode Rekening & Uraian</th>
                    <th className="px-3 py-3 text-right border-r border-slate-200">Pagu Total RAK</th>
                    <th className="px-4 py-3 text-right text-indigo-700 bg-indigo-50/50 border-r border-indigo-100">Anggaran Tersedia (Akumulatif)</th>
                    <th className="px-3 py-3 text-right text-amber-600 border-r border-slate-200">Komitmen Belanja</th>
                    <th className="px-3 py-3 text-right text-rose-600 border-r border-slate-200">Realisasi Belanja</th>
                    <th className="px-4 py-3 text-right text-emerald-700">Sisa Anggaran Aktif</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {accounts.reduce((rows, acc, idx, arr) => {
                    if (
                      idx === 0 ||
                      acc.sub_kegiatan !== arr[idx - 1].sub_kegiatan ||
                      acc.kegiatan !== arr[idx - 1].kegiatan ||
                      acc.program !== arr[idx - 1].program
                    ) {
                      let displaySubKeg = acc.sub_kegiatan || '';
                      let sumberDana = '';
                      if (displaySubKeg.includes('Sumber Pendanaan')) {
                        const parts = displaySubKeg.split('Sumber Pendanaan');
                        displaySubKeg = parts[0].trim();
                        sumberDana = parts[1].replace(/^[:\s]+/, '').trim();
                      }

                      const subCodeMatch = displaySubKeg.match(/^(\d\.\d{2}\.\d{2}\.\d\.\d{2}\.\d{4})/);
                      const permMeta =
                        (subCodeMatch && permLookup.bySubCode[subCodeMatch[1]]) ||
                        permLookup.byCode[acc.kode_rekening] ||
                        null;

                      const resolvedProgram = acc.program || (permMeta ? `${permMeta.nomor_program} - ${permMeta.program}`.trim() : '');
                      const resolvedKegiatan = acc.kegiatan || (permMeta ? `${permMeta.nomor_kegiatan} - ${permMeta.kegiatan}`.trim() : '');
                      const resolvedSubKeg = displaySubKeg || (permMeta ? `${permMeta.nomor_sub_kegiatan} - ${permMeta.sub_kegiatan}`.trim() : '');
                      const resolvedSumberDana = sumberDana || permMeta?.sumber_dana || '';

                      rows.push(
                        <tr key={`header-${idx}`} className="bg-slate-100/80 border-y border-slate-200">
                          <td colSpan="6" className="px-4 py-3 sticky left-0 space-y-1.5">
                            {(resolvedProgram || resolvedKegiatan) && (
                              <div className="flex flex-wrap items-center gap-2 mb-1">
                                {resolvedProgram && <span className="px-2 py-0.5 bg-indigo-100 text-indigo-700 text-[10px] font-bold rounded shadow-sm">Program: {resolvedProgram}</span>}
                                {resolvedKegiatan && <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 text-[10px] font-bold rounded shadow-sm">Kegiatan: {resolvedKegiatan}</span>}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                              {resolvedSubKeg && <span className="px-2 py-1 bg-sky-100 text-sky-700 text-[11px] font-extrabold rounded-md shadow-sm border border-sky-200">Sub Kegiatan: {resolvedSubKeg}</span>}
                              {resolvedSumberDana && <span className="px-2 py-1 bg-amber-100 text-amber-800 text-[10px] font-bold rounded-md shadow-sm border border-amber-200 flex items-center gap-1">Sumber Dana: {resolvedSumberDana}</span>}
                              {(!resolvedProgram && !resolvedKegiatan && !resolvedSubKeg) && <span className="text-slate-500 text-[11px] italic">Sub Kegiatan Tidak Terdeteksi</span>}
                            </div>
                          </td>
                        </tr>
                      );
                    }

                    const totalBulan = acc.bulan_jan + acc.bulan_feb + acc.bulan_mar + acc.bulan_apr + acc.bulan_mei + acc.bulan_jun + acc.bulan_jul + acc.bulan_ags + acc.bulan_sep + acc.bulan_okt + acc.bulan_nov + acc.bulan_des;
                    const isValid = totalBulan === acc.anggaran_tahun;
                    
                    const months = ['bulan_jan','bulan_feb','bulan_mar','bulan_apr','bulan_mei','bulan_jun','bulan_jul','bulan_ags','bulan_sep','bulan_okt','bulan_nov','bulan_des'];
                    const anggaranTersedia = months.slice(0, currentMonth).reduce((sum, m) => sum + (acc[m] || 0), 0);
                    const komitmen = acc.total_komitmen || 0;
                    const realisasi = acc.total_realisasi || 0;
                    const sisa = anggaranTersedia - komitmen - realisasi;

                    rows.push(
                    <tr key={`row-${idx}`} className={`transition-colors ${!isValid ? 'bg-rose-50/80 hover:bg-rose-100' : 'hover:bg-slate-50'}`}>
                      <td className="px-4 py-3 sticky left-0 bg-inherit border-r border-slate-100 shadow-[1px_0_0_0_#f1f5f9]">
                        <div className="font-mono text-[11px] font-bold text-slate-800">{acc.kode_rekening}</div>
                        <div className="text-[11.5px] text-slate-600 leading-tight mt-0.5 max-w-sm">{acc.uraian}</div>
                        {!isValid && <div className="text-[10px] text-rose-600 font-semibold mt-1">⚠️ Peringatan: Total RAK (Rp {totalBulan.toLocaleString()}) tidak sama dengan Pagu (Rp {acc.anggaran_tahun.toLocaleString()})</div>}
                      </td>
                      <td className="px-3 py-3 text-xs font-bold text-slate-600 text-right whitespace-nowrap border-r border-slate-100">
                        Rp {acc.anggaran_tahun.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-sm font-extrabold text-indigo-700 text-right whitespace-nowrap bg-indigo-50/30 border-r border-indigo-100/50">
                        Rp {anggaranTersedia.toLocaleString()}
                      </td>
                      <td className="px-3 py-3 text-xs font-semibold text-amber-500 text-right whitespace-nowrap border-r border-slate-100">
                        Rp {komitmen.toLocaleString()}
                      </td>
                      <td className="px-3 py-3 text-xs font-semibold text-rose-500 text-right whitespace-nowrap border-r border-slate-100">
                        Rp {realisasi.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-emerald-600 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          <span>Rp {sisa.toLocaleString()}</span>
                          <span className="flex items-center gap-1">
                            <button
                              type="button"
                              title="Edit Rekening RAK"
                              onClick={() => setEditingRak({ ...acc })}
                              className="p-1 rounded hover:bg-indigo-100 text-slate-400 hover:text-indigo-700"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Hapus Rekening RAK"
                              onClick={() => handleDeleteRak(acc)}
                              className="p-1 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        </div>
                      </td>
                    </tr>
                    );
                    return rows;
                  }, [])}
                </tbody>
              </table>
            </div>
            
            <div className="bg-amber-50 border-t border-amber-100 px-6 py-4">
              <div className="flex gap-3">
                <AlertCircle className="w-5 h-5 text-amber-500 shrink-0" />
                <div className="text-xs text-amber-800 leading-relaxed">
                  <span className="font-bold block mb-0.5">Catatan Penting SIPD:</span>
                  Anggaran Tersedia pada bulan <b>{['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'][currentMonth-1]}</b> merupakan akumulasi RAK dari bulan Januari hingga bulan tersebut (prinsip Rollover Kas). Pastikan ketersediaan anggaran sebelum menerbitkan Surat Penetapan / SPPBJ.
                </div>
              </div>
            </div>

          </div>
        </div>
      ))}

      {showRakModal && (
        <RAKUploadModal
          satkerId={idSatker}
          onClose={() => setShowRakModal(false)}
          onSuccess={() => {
            setShowRakModal(false);
            setActiveTab('rak');
            fetchRAK();
          }}
        />
      )}

      {showDpaModal && (
        <DpaMasterUploadModal
          satkerId={idSatker}
          onClose={() => setShowDpaModal(false)}
          onSuccess={(count) => {
            setShowDpaModal(false);
            setActiveTab('dpa');
            fetchRAK();
            alert(`✅ Master DPA berhasil diimpor (${count} kode rekening tersimpan)!`);
          }}
        />
      )}
      {editingRak && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleSaveRakEdit} className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-800">Edit Rekening RAK</h4>
              <button type="button" onClick={() => setEditingRak(null)} className="p-1 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Kode Rekening</label>
              <input
                type="text"
                value={editingRak.kode_rekening || ''}
                onChange={(e) => setEditingRak({ ...editingRak, kode_rekening: e.target.value })}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Uraian Rekening</label>
              <textarea
                rows={2}
                value={editingRak.uraian || ''}
                onChange={(e) => setEditingRak({ ...editingRak, uraian: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Pagu Total RAK (Rp)</label>
              <input
                type="number"
                min="0"
                value={editingRak.anggaran_tahun ?? 0}
                onChange={(e) => setEditingRak({ ...editingRak, anggaran_tahun: e.target.value })}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                required
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingRak(null)} className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl">
                Simpan Perubahan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
