import React, { useState, useMemo } from 'react';
import { ChevronDown, ChevronRight, AlertTriangle, Calendar, MapPin, Layers } from 'lucide-react';
import { getProgramTotal, getKegiatanTotal, getSubKegiatanTotal } from '../../utils/permendagriLookup';

const BULAN_LABELS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const fmtRp = (val) => `Rp ${(Number(val) || 0).toLocaleString('id-ID')}`;

export default function PermendagriDpaTree({ data, search = '' }) {
  const [expandedNodes, setExpandedNodes] = useState({});
  const [showWarnings, setShowWarnings] = useState(false);
  const [highlightedKey, setHighlightedKey] = useState(null);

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
                <span className="text-xs font-mono font-bold text-indigo-800 whitespace-nowrap shrink-0">{fmtRp(getProgramTotal(prog))}</span>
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
                      <span className="text-xs font-mono font-semibold text-slate-700 whitespace-nowrap shrink-0">{fmtRp(getKegiatanTotal(keg))}</span>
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
                            <div className="text-right shrink-0">
                              <div className="text-[10px] text-slate-400 uppercase font-semibold">Pagu Sub Kegiatan</div>
                              <div className="text-xs font-mono font-bold text-indigo-700">{fmtRp(getSubKegiatanTotal(sub))}</div>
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
                                      <span className="font-mono text-xs font-bold text-slate-800 whitespace-nowrap">{fmtRp(rek.jumlah)}</span>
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
                                                        </tr>
                                                      </thead>
                                                      <tbody className="divide-y divide-slate-50">
                                                        {komp.rincian.map((r, ri) => (
                                                          <tr key={ri} className="text-slate-600">
                                                            <td className="py-1 pr-2">
                                                              <div>{r.uraian || '-'}</div>
                                                              {r.spesifikasi && <div className="text-[10px] text-slate-400">Spesifikasi: {r.spesifikasi}</div>}
                                                            </td>
                                                            <td className="py-1 px-2 font-mono whitespace-nowrap">{r.koefisien_teks || r.koefisien || '-'}</td>
                                                            <td className="py-1 px-2 whitespace-nowrap">{r.satuan || '-'}</td>
                                                            <td className="py-1 px-2 text-right font-mono whitespace-nowrap">{fmtRp(r.harga)}</td>
                                                            <td className="py-1 px-2 text-right font-mono whitespace-nowrap">{r.ppn_persen ? `${r.ppn_persen}%` : '0%'}</td>
                                                            <td className="py-1 pl-2 text-right font-mono font-semibold text-slate-800 whitespace-nowrap">{fmtRp(r.jumlah)}</td>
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
    </div>
  );
}
