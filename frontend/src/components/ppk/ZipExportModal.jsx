import React, { useState, useEffect } from 'react';
import { Archive, CheckSquare, Square, X, Loader2, Download } from 'lucide-react';

/**
 * Modal checklist untuk memilih dokumen pengadaan yang akan diunduh sekaligus dalam 1 file .zip.
 */
export default function ZipExportModal({
  isOpen,
  onClose,
  onConfirm,
  isMaintenanceDoc = false,
  packageMetadata = {},
  hasNeg = true,
  hasBahp = true,
  isExporting = false,
  progressText = '',
}) {
  const allDocs = [
    {
      id: 'dpp',
      label: 'DPP (Dokumen Persiapan Pengadaan)',
      nomor: packageMetadata?.nomor_dpp || '',
      disabled: false,
      reason: '',
    },
    {
      id: 'nd',
      label: 'Nota Dinas Usulan Pengadaan',
      nomor: packageMetadata?.nomor_nd || '',
      disabled: false,
      reason: '',
    },
    {
      id: 'bahp',
      label: 'BAHP (Berita Acara Hasil Pemilihan)',
      nomor: packageMetadata?.nomor_bahp || '',
      disabled: !hasNeg,
      reason: !hasNeg ? 'Menunggu tahap negosiasi PP' : '',
    },
    ...(isMaintenanceDoc
      ? [
          {
            id: 'spk',
            label: 'SPK (Surat Perintah Kerja Pemeliharaan)',
            nomor: packageMetadata?.nomor_spk || '',
            disabled: !hasBahp,
            reason: !hasBahp ? 'Menunggu BAHP selesai' : '',
          },
          {
            id: 'skp',
            label: 'SKP (Surat Pernyataan Kesanggupan)',
            nomor: packageMetadata?.nomor_skp || '',
            disabled: !hasBahp,
            reason: !hasBahp ? 'Menunggu BAHP selesai' : '',
          },
        ]
      : []),
  ];

  const [selectedIds, setSelectedIds] = useState([]);

  useEffect(() => {
    if (isOpen) {
      setSelectedIds(allDocs.filter((d) => !d.disabled).map((d) => d.id));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isMaintenanceDoc, hasNeg, hasBahp]);

  if (!isOpen) return null;

  const selectableDocs = allDocs.filter((d) => !d.disabled);
  const allSelected =
    selectableDocs.length > 0 && selectableDocs.every((d) => selectedIds.includes(d.id));

  const toggleDoc = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectableDocs.map((d) => d.id));
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 print:hidden"
      onClick={() => !isExporting && onClose()}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-gradient-to-r from-indigo-600 to-violet-600 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Archive className="w-5 h-5" />
            <div>
              <h3 className="text-sm font-bold leading-tight">Download Paket Dokumen PDF (.ZIP)</h3>
              <p className="text-[11px] text-indigo-100">
                Pilih dokumen PDF yang ingin digabung menjadi satu arsip ZIP
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-white/20 transition-colors disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Daftar Dokumen ({selectedIds.length}/{selectableDocs.length} dipilih)
            </span>
            <button
              type="button"
              disabled={isExporting}
              onClick={toggleAll}
              className="text-xs font-bold text-indigo-600 hover:text-indigo-800 disabled:opacity-50"
            >
              {allSelected ? 'Batal Semua' : 'Pilih Semua'}
            </button>
          </div>

          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {allDocs.map((doc) => {
              const checked = selectedIds.includes(doc.id);
              return (
                <label
                  key={doc.id}
                  className={`flex items-start gap-3 p-3 rounded-xl border transition-all ${
                    doc.disabled
                      ? 'bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed'
                      : checked
                        ? 'bg-indigo-50/70 border-indigo-300 cursor-pointer'
                        : 'bg-white border-slate-200 hover:border-indigo-200 cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={doc.disabled || isExporting}
                    onChange={() => toggleDoc(doc.id)}
                    className="sr-only"
                  />
                  <div className="mt-0.5 text-indigo-600 shrink-0">
                    {checked ? (
                      <CheckSquare className="w-4 h-4" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-bold text-slate-800">{doc.label}</div>
                    {doc.disabled ? (
                      <div className="text-[10px] text-amber-600 font-semibold mt-0.5">
                        {doc.reason}
                      </div>
                    ) : (
                      <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                        {doc.nomor ? `No: ${doc.nomor}` : 'Nomor otomatis / default'}
                      </div>
                    )}
                  </div>
                </label>
              );
            })}
          </div>

          {isExporting && (
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 flex items-center gap-2.5 text-xs text-indigo-800 font-semibold">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{progressText || 'Menyiapkan file ZIP...'}</span>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-xl transition-colors disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={isExporting || selectedIds.length === 0}
            onClick={() => onConfirm(selectedIds)}
            className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl flex items-center gap-1.5 shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isExporting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Memproses...</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                <span>Unduh ZIP ({selectedIds.length} Dokumen)</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
