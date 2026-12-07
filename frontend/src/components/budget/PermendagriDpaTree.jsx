import React, { useState, useMemo } from 'react';
import { ChevronDown, ChevronRight, AlertTriangle, Calendar, MapPin, Layers, Pencil, Trash2, X } from 'lucide-react';
import { getProgramTotal, getKegiatanTotal, getSubKegiatanTotal } from '../../utils/permendagriLookup';

const BULAN_LABELS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const fmtRp = (val) => `Rp ${(Number(val) || 0).toLocaleString('id-ID')}`;

export default function PermendagriDpaTree({ data, search = '', onUpdateData }) {
  const [expandedNodes, setExpandedNodes] = useState({});
  const [showWarnings, setShowWarnings] = useState(false);
  const [highlightedKey, setHighlightedKey] = useState(null);
  const [editTarget, setEditTarget] = useState(null);

  const cloneData = () => JSON.parse(JSON.stringify(data || { program: [] }));

  const calcRincianTotal = (koefText, hargaVal, ppnVal) => {
    const nums = String(koefText || '').match(/\d+(?:[.,]\d+)?/g);
    if (!nums || nums.length === 0) return null;
    const multiplier = nums.reduce((acc, n) => acc * (parseFloat(n.replace(',', '.')) || 1), 1);
    const harga = Number(hargaVal) || 0;
    const ppn = Number(ppnVal) || 0;
    return Math.round(multiplier * harga * (1 + ppn / 100));
  };

  const handleDeleteNode = (type, indices, label) => {
    if (!onUpdateData) return;
    if (!confirm(`Hapus ${type} "${label}" dari DPA?`)) return;
    const next = cloneData();
    const { pIdx, kIdx, sIdx, rIdx } = indices;
    if (type === 'Program') {
      next.program.splice(pIdx, 1);
    } else if (type === 'Kegiatan') {
      next.program[pIdx]?.kegiatan?.splice(kIdx, 1);
    } else if (type === 'Sub Kegiatan') {
      next.program[pIdx]?.kegiatan?.[kIdx]?.sub_kegiatan?.splice(sIdx, 1);
    } else if (type === 'Rekening') {
      const sub = next.program[pIdx]?.kegiatan?.[kIdx]?.sub_kegiatan?.[sIdx];
      if (sub?.rekening) {
        sub.rekening.splice(rIdx, 1);
        sub.jumlah_anggaran_sub_kegiatan = sub.rekening.reduce((s, r) => s + (Number(r.jumlah) || 0), 0);
      }
    } else if (type === 'Rincian') {
      const { pkIdx, kmIdx, ri } = indices;
      const sub = next.program[pIdx]?.kegiatan?.[kIdx]?.sub_kegiatan?.[sIdx];
      const rek = sub?.rekening?.[rIdx];
      const pkt = rek?.paket?.[pkIdx];
      const komp = pkt?.komponen?.[kmIdx];
      if (komp?.rincian) {
        komp.rincian.splice(ri, 1);
        komp.jumlah = komp.rincian.reduce((s, item) => s + (Number(item.jumlah) || 0), 0);
        pkt.jumlah = (pkt.komponen || []).reduce((s, k) => s + (Number(k.jumlah) || 0), 0);
        rek.jumlah = (rek.paket || []).reduce((s, p) => s + (Number(p.jumlah) || 0), 0);
        if (sub) {
          sub.jumlah_anggaran_sub_kegiatan = (sub.rekening || []).reduce((s, r) => s + (Number(r.jumlah) || 0), 0);
        }
      }
    }
    onUpdateData(next);
  };

  const handleSaveEdit = (e) => {
    e.preventDefault();
    if (!onUpdateData || !editTarget) return;
    const next = cloneData();
    const { type, pIdx, kIdx, sIdx, rIdx, kode, nama, jumlah } = editTarget;
    if (type === 'Program' && next.program[pIdx]) {
      next.program[pIdx].kode = kode.trim();
      next.program[pIdx].nama = nama.trim();
    } else if (type === 'Kegiatan' && next.program[pIdx]?.kegiatan?.[kIdx]) {
      next.program[pIdx].kegiatan[kIdx].kode = kode.trim();
      next.program[pIdx].kegiatan[kIdx].nama = nama.trim();
    } else if (type === 'Sub Kegiatan' && next.program[pIdx]?.kegiatan?.[kIdx]?.sub_kegiatan?.[sIdx]) {
      const sub = next.program[pIdx].kegiatan[kIdx].sub_kegiatan[sIdx];
      sub.kode = kode.trim();
      sub.nama = nama.trim();
      if (jumlah !== '' && !Number.isNaN(Number(jumlah))) {
        sub.pagu = Number(jumlah);
      }
    } else if (type === 'Rekening' && next.program[pIdx]?.kegiatan?.[kIdx]?.sub_kegiatan?.[sIdx]?.rekening?.[rIdx]) {
      const rek = next.program[pIdx].kegiatan[kIdx].sub_kegiatan[sIdx].rekening[rIdx];
      rek.kode = kode.trim();
      rek.uraian = nama.trim();
      if (jumlah !== '' && !Number.isNaN(Number(jumlah))) {
        rek.jumlah = Number(jumlah);
      }
    } else if (type === 'Rincian') {
      const { pkIdx, kmIdx, ri, spesifikasi, koefisien_teks, satuan, harga, ppn_persen } = editTarget;
      const sub = next.program[pIdx]?.kegiatan?.[kIdx]?.sub_kegiatan?.[sIdx];
      const rek = sub?.rekening?.[rIdx];
      const pkt = rek?.paket?.[pkIdx];
      const komp = pkt?.komponen?.[kmIdx];
      const item = komp?.rincian?.[ri];
      if (item) {
        item.uraian = nama.trim();
        item.spesifikasi = (spesifikasi || '').trim();
        item.koefisien_teks = (koefisien_teks || '').trim();
        item.satuan = (satuan || '').trim();
        item.harga = Number(harga) || 0;
        item.ppn_persen = Number(ppn_persen) || 0;
        item.jumlah = Number(jumlah) || 0;
        komp.jumlah = (komp.rincian || []).reduce((s, x) => s + (Number(x.jumlah) || 0), 0);
        pkt.jumlah = (pkt.komponen || []).reduce((s, k) => s + (Number(k.jumlah) || 0), 0);
        rek.jumlah = (rek.paket || []).reduce((s, p) => s + (Number(p.jumlah) || 0), 0);
        if (sub) {
          sub.jumlah_anggaran_sub_kegiatan = (sub.rekening || []).reduce((s, r) => s + (Number(r.jumlah) || 0), 0);
        }
      }
    }
    onUpdateData(next);
    setEditTarget(null);
  };

  const toggle = (key, defaultOpen = true) => {
    setExpandedNodes((prev) => ({
      ...prev,
      [key]: !(key in prev ? prev[key] : defaultOpen),
    }));
  };

  const isOpen = (key, defaultOpen = true) => (key in expandedNodes ? expandedNodes[key] : defaultOpen);

  const query = search.trim().toLowerCase();

  const filteredPrograms = useMemo(() => {
    const programs = data?.program || [];
    if (!query) return programs;
    return programs
      .map((prog) => {
        const kegList = (prog.kegiatan || [])
          .map((keg) => {
            const subList = (keg.sub_kegiatan || [])
              .map((sub) => {
                const subMatch =
                  (sub.kode || '').toLowerCase().includes(query) ||
                  (sub.nama || '').toLowerCase().includes(query);
                if (subMatch) return sub;
                const rekList = (sub.rekening || []).filter((rek) => {
                  if (
                    (rek.kode || '').toLowerCase().includes(query) ||
                    (rek.uraian || '').toLowerCase().includes(query)
                  ) {
                    return true;
                  }
                  return (rek.paket || []).some(
                    (pkt) =>
                      (pkt.nama || '').toLowerCase().includes(query) ||
                      (pkt.komponen || []).some(
                        (k) =>
                          (k.nama || '').toLowerCase().includes(query) ||
                          (k.rincian || []).some((r) => (r.uraian || '').toLowerCase().includes(query))
                      )
                  );
                });
                return rekList.length > 0 ? { ...sub, rekening: rekList } : null;
              })
              .filter(Boolean);
            return subList.length > 0 ? { ...keg, sub_kegiatan: subList } : null;
          })
          .filter(Boolean);
        return kegList.length > 0 ? { ...prog, kegiatan: kegList } : null;
      })
      .filter(Boolean);
  }, [data, query]);

  const warnings = data?.peringatan || [];

  const handleJumpToWarning = (w) => {
    const targetCode = typeof w === 'object' ? w?.kode : null;
    if (!targetCode) return;

    const msgNums = typeof w?.pesan === 'string'
      ? (w.pesan.match(/\d+(?:\.\d+)?/g) || []).map((n) => parseFloat(n)).filter((n) => !Number.isNaN(n) && n > 0)
      : [];

    const rekMatches = [];
    const programs = filteredPrograms || [];
    for (let pIdx = 0; pIdx < programs.length; pIdx++) {
      const prog = programs[pIdx];
      const pKey = `p-${prog.kode || pIdx}`;
      if (prog.kode === targetCode) {
        setExpandedNodes((prev) => ({ ...prev, [pKey]: true }));
        setHighlightedKey(pKey);
        setTimeout(() => document.getElementById(pKey)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
        return;
      }
      const kegs = prog.kegiatan || [];
      for (let kIdx = 0; kIdx < kegs.length; kIdx++) {
        const keg = kegs[kIdx];
        const kKey = `${pKey}-k-${keg.kode || kIdx}`;
        if (keg.kode === targetCode) {
          setExpandedNodes((prev) => ({ ...prev, [pKey]: true, [kKey]: true }));
          setHighlightedKey(kKey);
          setTimeout(() => document.getElementById(kKey)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
          return;
        }
        const subs = keg.sub_kegiatan || [];
        for (let sIdx = 0; sIdx < subs.length; sIdx++) {
          const sub = subs[sIdx];
          const sKey = `${kKey}-s-${sub.kode || sIdx}`;
          if (sub.kode === targetCode) {
            setExpandedNodes((prev) => ({ ...prev, [pKey]: true, [kKey]: true, [sKey]: true }));
            setHighlightedKey(sKey);
            setTimeout(() => document.getElementById(sKey)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
            return;
          }
          const reks = sub.rekening || [];
          for (let rIdx = 0; rIdx < reks.length; rIdx++) {
            const rek = reks[rIdx];
            const rKey = `${sKey}-r-${rek.kode || rIdx}`;
            if (rek.kode === targetCode) {
              rekMatches.push({ pKey, kKey, sKey, rKey, rek });
            }
          }
        }
      }
    }

    if (rekMatches.length === 0) return;

    let chosen = rekMatches[0];
    if (rekMatches.length > 1 && msgNums.length > 0) {
      const exact = rekMatches.find(({ rek }) =>
        (rek.paket || []).some((pkt) =>
          (pkt.komponen || []).some((komp) =>
            (komp.rincian || []).some((r) => {
              const vals = [r.koefisien, r.harga, r.jumlah]
                .map((v) => parseFloat(String(v ?? '').replace(/[^\d.]/g, '')))
                .filter((v) => !Number.isNaN(v) && v > 0);
              return vals.some((v) => msgNums.some((m) => Math.abs(v - m) < 0.01));
            })
          )
        )
      );
      if (exact) chosen = exact;
    }

    setExpandedNodes((prev) => ({
      ...prev,
      [chosen.pKey]: true,
      [chosen.kKey]: true,
      [chosen.sKey]: true,
      [chosen.rKey]: true,
    }));
    setHighlightedKey(chosen.rKey);
    setTimeout(() => document.getElementById(chosen.rKey)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
  };

  return (
    <div className="divide-y divide-slate-100">
      {warnings.length > 0 && (
        <div className="bg-amber-50/90 border-b border-amber-200 px-6 py-3">
          <button
            type="button"
            onClick={() => setShowWarnings((s) => !s)}
            className="flex items-center justify-between w-full text-left text-xs font-semibold text-amber-800"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              {warnings.length} Catatan Validasi Hitung Dokumen (Permendagri 77/2020)
            </span>
            <span className="text-[11px] underline">{showWarnings ? 'Sembunyikan' : 'Lihat Detail'}</span>
          </button>
          {showWarnings && (
            <ul className="mt-2 space-y-1 text-[11px] text-amber-900 list-disc pl-5 max-h-48 overflow-y-auto">
              {warnings.map((w, idx) => (
                <li
                  key={idx}
                  onDoubleClick={() => handleJumpToWarning(w)}
                  title={typeof w === 'object' && w?.kode ? 'Klik 2x untuk menuju item anomali' : undefined}
                  className={typeof w === 'object' && w?.kode ? 'cursor-pointer hover:bg-amber-100/80 rounded px-1.5 py-0.5 transition-colors select-none' : ''}
                >
                  {typeof w === 'string' ? w : `${w.pesan || w.level || 'Peringatan'} ${w.kode ? `(${w.kode})` : ''} ${w.halaman ? `[Hal. ${w.halaman}]` : ''}`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {filteredPrograms.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">
          Tidak ada data DPA yang cocok dengan pencarian "{search}".
        </div>
      ) : (
        filteredPrograms.map((prog, pIdx) => {
          const pKey = `p-${prog.kode || pIdx}`;
          const pOpen = isOpen(pKey, true);
          return (
            <div key={pKey} className="bg-white">
              <button
                type="button"
                onClick={() => toggle(pKey, true)}
                className="w-full px-6 py-3 bg-slate-100/80 hover:bg-slate-100 flex items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {pOpen ? <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />}
                  <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 shrink-0">{prog.kode}</span>
                  <span className="text-xs font-bold text-slate-800 truncate">{prog.nama}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs font-mono font-bold text-indigo-800 whitespace-nowrap">{fmtRp(getProgramTotal(prog))}</span>
                  {onUpdateData && (
                    <span className="flex items-center gap-1 ml-1" onClick={(e) => e.stopPropagation()}>
                      <button type="button" title="Hapus Program" onClick={() => handleDeleteNode('Program', { pIdx }, prog.nama || prog.kode)} className="p-1 rounded hover:bg-rose-100 text-slate-500 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                    </span>
                  )}
                </div>
              </button>

              {pOpen && (prog.kegiatan || []).map((keg, kIdx) => {
                const kKey = `${pKey}-k-${keg.kode || kIdx}`;
                const kOpen = isOpen(kKey, true);
                return (
                  <div key={kKey} className="border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => toggle(kKey, true)}
                      className="w-full pl-10 pr-6 py-2.5 bg-slate-50/60 hover:bg-slate-50 flex items-center justify-between gap-3 text-left"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {kOpen ? <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
                        <span className="text-[11px] font-mono font-semibold text-slate-700 shrink-0">{keg.kode}</span>
                        <span className="text-xs font-semibold text-slate-700 truncate">{keg.nama}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-mono font-semibold text-slate-700 whitespace-nowrap">{fmtRp(getKegiatanTotal(keg))}</span>
                        {onUpdateData && (
                          <span className="flex items-center gap-1 ml-1" onClick={(e) => e.stopPropagation()}>
                            <button type="button" title="Hapus Kegiatan" onClick={() => handleDeleteNode('Kegiatan', { pIdx, kIdx }, keg.nama || keg.kode)} className="p-1 rounded hover:bg-rose-100 text-slate-500 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                          </span>
                        )}
                      </div>
                    </button>

                    {kOpen && (keg.sub_kegiatan || []).map((sub, sIdx) => {
                      const sKey = `${kKey}-s-${sub.kode || sIdx}`;
                      const sOpen = isOpen(sKey, true);
                      const rakKey = `${sKey}-rak`;
                      const rakOpen = isOpen(rakKey, false);
                      return (
                        <div key={sKey} className="border-t border-slate-100 pl-12 pr-6 py-3 space-y-2.5">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => toggle(sKey, true)}
                              className="flex items-start gap-2 text-left"
                            >
                              {sOpen ? <ChevronDown className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" /> : <ChevronRight className="w-4 h-4 text-indigo-600 mt-0.5 shrink-0" />}
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-mono font-bold text-indigo-700">{sub.kode}</span>
                                  <span className="text-xs font-bold text-slate-800">{sub.nama}</span>
                                  {sub.halaman_pdf && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">Hal. {sub.halaman_pdf}</span>
                                  )}
                                </div>
                                <div className="flex flex-wrap gap-3 mt-1 text-[11px] text-slate-500">
                                  {sub.lokasi && <span className="flex items-center gap-1"><MapPin className="w-3 h-3" /> {sub.lokasi}</span>}
                                  {Array.isArray(sub.sumber_pendanaan) && sub.sumber_pendanaan.length > 0 && (
                                    <span className="flex items-center gap-1"><Layers className="w-3 h-3" /> {sub.sumber_pendanaan.join(', ')}</span>
                                  )}
                                </div>
                              </div>
                            </button>
                            <div className="flex items-center gap-2 shrink-0">
                              <div className="text-right">
                                <div className="text-[10px] text-slate-400 uppercase font-semibold">Pagu Sub Kegiatan</div>
                                <div className="text-xs font-mono font-bold text-indigo-700">{fmtRp(getSubKegiatanTotal(sub))}</div>
                              </div>
                              {onUpdateData && (
                                <span className="flex items-center gap-1 ml-1">
                                  <button type="button" title="Hapus Sub Kegiatan" onClick={() => handleDeleteNode('Sub Kegiatan', { pIdx, kIdx, sIdx }, sub.nama || sub.kode)} className="p-1 rounded hover:bg-rose-100 text-slate-500 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                                </span>
                              )}
                            </div>
                          </div>

                          {sub.rencana_realisasi_bulanan && (
                            <div>
                              <button
                                type="button"
                                onClick={() => toggle(rakKey, false)}
                                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 hover:underline"
                              >
                                <Calendar className="w-3.5 h-3.5" />
                                {rakOpen ? 'Sembunyikan' : 'Lihat'} Rencana Realisasi per Bulan (DPA)
                              </button>
                              {rakOpen && (
                                <div className="mt-2 grid grid-cols-3 sm:grid-cols-6 gap-1.5 bg-emerald-50/50 p-2.5 rounded-xl border border-emerald-100">
                                  {BULAN_LABELS.map((b) => {
                                    const key = b.toLowerCase();
                                    const val = sub.rencana_realisasi_bulanan[key] ?? sub.rencana_realisasi_bulanan[b] ?? 0;
                                    return (
                                      <div key={b} className="bg-white rounded-lg px-2 py-1 border border-emerald-100/80">
                                        <div className="text-[10px] text-slate-400">{b.slice(0, 3)}</div>
                                        <div className="text-[11px] font-mono font-semibold text-slate-700">{fmtRp(val)}</div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          {sOpen && (
                            <div className="space-y-2 pt-1">
                              {(sub.rekening || []).map((rek, rIdx) => {
                                const rKey = `${sKey}-r-${rek.kode || rIdx}`;
                                const rOpen = isOpen(rKey, false);
                                return (
                                  <div
                                    key={rKey}
                                    id={rKey}
                                    className={`border rounded-xl overflow-hidden transition-all ${highlightedKey === rKey ? 'border-amber-500 ring-2 ring-amber-300 bg-amber-50/40' : 'border-slate-200'}`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => toggle(rKey, false)}
                                      className="w-full px-3.5 py-2 bg-white hover:bg-slate-50 flex items-center justify-between gap-3 text-left"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        {rOpen ? <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                                        <span className="font-mono text-xs font-bold text-indigo-700 whitespace-nowrap">{rek.kode}</span>
                                        <span className="text-xs text-slate-700 truncate">{rek.uraian}</span>
                                      </div>
                                      <div className="flex items-center gap-2 shrink-0">
                                        <span className="font-mono text-xs font-bold text-slate-800 whitespace-nowrap">{fmtRp(rek.jumlah)}</span>
                                        {onUpdateData && (
                                          <span className="flex items-center gap-1 ml-1" onClick={(e) => e.stopPropagation()}>
                                            <button type="button" title="Hapus Rekening" onClick={() => handleDeleteNode('Rekening', { pIdx, kIdx, sIdx, rIdx }, rek.uraian || rek.kode)} className="p-1 rounded hover:bg-rose-100 text-slate-500 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                                          </span>
                                        )}
                                      </div>
                                    </button>

                                    {rOpen && (
                                      <div className="bg-slate-50/70 border-t border-slate-100 px-3.5 py-2.5 space-y-2.5">
                                        {(rek.paket || []).map((pkt, pkIdx) => (
                                          <div key={pkIdx} className="bg-white border border-slate-200/80 rounded-lg p-2.5 space-y-2">
                                            <div className="flex items-center justify-between gap-2 text-xs">
                                              <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-700">
                                                <span className="font-mono text-[11px] text-slate-500">[ # ]</span>
                                                <span>{pkt.nama || 'Paket Belanja'}</span>
                                                {pkt.sumber_dana && (
                                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200">
                                                    {pkt.sumber_dana}
                                                  </span>
                                                )}
                                              </div>
                                              <span className="font-mono font-bold text-slate-700 whitespace-nowrap">{fmtRp(pkt.jumlah)}</span>
                                            </div>

                                            {(pkt.komponen || []).map((komp, kmIdx) => (
                                              <div key={kmIdx} className="pl-3 border-l-2 border-indigo-100 space-y-1">
                                                <div className="flex items-center justify-between text-[11px] font-medium text-slate-700">
                                                  <span><span className="font-mono text-slate-400">[ - ]</span> {komp.nama}</span>
                                                  <span className="font-mono font-semibold">{fmtRp(komp.jumlah)}</span>
                                                </div>
                                                {Array.isArray(komp.rincian) && komp.rincian.length > 0 && (
                                                  <div className="overflow-x-auto">
                                                    <table className="w-full text-[11px] text-left">
                                                      <thead>
                                                        <tr className="text-[10px] text-slate-400 border-b border-slate-100">
                                                          <th className="py-1 pr-2">Uraian / Spesifikasi</th>
                                                          <th className="py-1 px-2 whitespace-nowrap">Koefisien</th>
                                                          <th className="py-1 px-2">Satuan</th>
                                                          <th className="py-1 px-2 text-right">Harga</th>
                                                          <th className="py-1 px-2 text-right">PPN</th>
                                                          <th className="py-1 pl-2 text-right">Jumlah</th>
                                                          {onUpdateData && <th className="py-1 pl-2 text-right">Aksi</th>}
                                                        </tr>
                                                      </thead>
                                                      <tbody className="divide-y divide-slate-50">
                                                        {komp.rincian.map((r, ri) => (
                                                          <tr key={ri} className="text-slate-600 hover:bg-slate-50/80">
                                                            <td className="py-1 pr-2">
                                                              <div>{r.uraian || '-'}</div>
                                                              {r.spesifikasi && <div className="text-[10px] text-slate-400">Spesifikasi: {r.spesifikasi}</div>}
                                                            </td>
                                                            <td className="py-1 px-2 font-mono whitespace-nowrap">{r.koefisien_teks || r.koefisien || '-'}</td>
                                                            <td className="py-1 px-2 whitespace-nowrap">{r.satuan || '-'}</td>
                                                            <td className="py-1 px-2 text-right font-mono whitespace-nowrap">{fmtRp(r.harga)}</td>
                                                            <td className="py-1 px-2 text-right font-mono whitespace-nowrap">{r.ppn_persen ? `${r.ppn_persen}%` : '0%'}</td>
                                                            <td className="py-1 pl-2 text-right font-mono font-semibold text-slate-800 whitespace-nowrap">{fmtRp(r.jumlah)}</td>
                                                            {onUpdateData && (
                                                              <td className="py-1 pl-2 text-right whitespace-nowrap">
                                                                <span className="inline-flex items-center gap-1">
                                                                  <button
                                                                    type="button"
                                                                    title="Edit Uraian / Jumlah / Nilai"
                                                                    onClick={() => setEditTarget({
                                                                      type: 'Rincian',
                                                                      pIdx, kIdx, sIdx, rIdx, pkIdx, kmIdx, ri,
                                                                      kode: '',
                                                                      nama: r.uraian || '',
                                                                      spesifikasi: r.spesifikasi || '',
                                                                      koefisien_teks: r.koefisien_teks || r.koefisien || '',
                                                                      satuan: r.satuan || '',
                                                                      harga: r.harga ?? 0,
                                                                      ppn_persen: r.ppn_persen ?? 0,
                                                                      jumlah: r.jumlah ?? 0,
                                                                    })}
                                                                    className="p-1 rounded hover:bg-indigo-100 text-slate-400 hover:text-indigo-700"
                                                                  >
                                                                    <Pencil className="w-3 h-3" />
                                                                  </button>
                                                                  <button
                                                                    type="button"
                                                                    title="Hapus Rincian"
                                                                    onClick={() => handleDeleteNode('Rincian', { pIdx, kIdx, sIdx, rIdx, pkIdx, kmIdx, ri }, r.uraian || 'Rincian')}
                                                                    className="p-1 rounded hover:bg-rose-100 text-slate-400 hover:text-rose-600"
                                                                  >
                                                                    <Trash2 className="w-3 h-3" />
                                                                  </button>
                                                                </span>
                                                              </td>
                                                            )}
                                                          </tr>
                                                        ))}
                                                      </tbody>
                                                    </table>
                                                  </div>
                                                )}
                                              </div>
                                            ))}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          );
        })
      )}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form onSubmit={handleSaveEdit} className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-800">Edit {editTarget.type}</h4>
              <button type="button" onClick={() => setEditTarget(null)} className="p-1 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            {editTarget.type !== 'Rincian' && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Kode</label>
                <input
                  type="text"
                  value={editTarget.kode}
                  onChange={(e) => setEditTarget({ ...editTarget, kode: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  required
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {editTarget.type === 'Rekening' ? 'Uraian Rekening' : editTarget.type === 'Rincian' ? 'Uraian Objek' : `Nama ${editTarget.type}`}
              </label>
              <textarea
                rows={2}
                value={editTarget.nama}
                onChange={(e) => setEditTarget({ ...editTarget, nama: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                required
              />
            </div>
            {editTarget.type === 'Rincian' && (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">Spesifikasi</label>
                  <input
                    type="text"
                    value={editTarget.spesifikasi || ''}
                    onChange={(e) => setEditTarget({ ...editTarget, spesifikasi: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Koefisien</label>
                    <input
                      type="text"
                      value={editTarget.koefisien_teks || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const autoTotal = calcRincianTotal(val, editTarget.harga, editTarget.ppn_persen);
                        setEditTarget({
                          ...editTarget,
                          koefisien_teks: val,
                          ...(autoTotal !== null ? { jumlah: autoTotal } : {}),
                        });
                      }}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Satuan</label>
                    <input
                      type="text"
                      value={editTarget.satuan || ''}
                      onChange={(e) => setEditTarget({ ...editTarget, satuan: e.target.value })}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">Harga Satuan (Rp)</label>
                    <input
                      type="number"
                      min="0"
                      value={editTarget.harga ?? 0}
                      onChange={(e) => {
                        const val = e.target.value;
                        const autoTotal = calcRincianTotal(editTarget.koefisien_teks, val, editTarget.ppn_persen);
                        setEditTarget({
                          ...editTarget,
                          harga: val,
                          ...(autoTotal !== null ? { jumlah: autoTotal } : {}),
                        });
                      }}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">PPN (%)</label>
                    <input
                      type="number"
                      min="0"
                      value={editTarget.ppn_persen ?? 0}
                      onChange={(e) => {
                        const val = e.target.value;
                        const autoTotal = calcRincianTotal(editTarget.koefisien_teks, editTarget.harga, val);
                        setEditTarget({
                          ...editTarget,
                          ppn_persen: val,
                          ...(autoTotal !== null ? { jumlah: autoTotal } : {}),
                        });
                      }}
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </>
            )}
            {(editTarget.type === 'Rekening' || editTarget.type === 'Sub Kegiatan' || editTarget.type === 'Rincian') && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {editTarget.type === 'Rincian' ? 'Nilai Anggaran / Jumlah (Rp)' : 'Jumlah / Pagu (Rp)'}
                </label>
                <input
                  type="number"
                  min="0"
                  value={editTarget.jumlah}
                  onChange={(e) => setEditTarget({ ...editTarget, jumlah: e.target.value })}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  required
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditTarget(null)} className="px-4 py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl">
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
