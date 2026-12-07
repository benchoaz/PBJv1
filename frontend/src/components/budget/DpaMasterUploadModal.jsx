import React, { useState } from 'react';
import { X, UploadCloud, FileText, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { computeFileSha256, getUploadedDpaHashes, recordUploadedDpaHash } from '../../utils/dpaFileHash';
import { useFiscalYear } from '../../hooks/useFiscalYear';
import { useAuth } from '../../hooks/useAuth';
import { extractPermendagriOpds, confirmOpdMismatchOrThrow } from '../../utils/opdValidator';
import { formatSumberDana } from '../../utils/permendagriLookup';

function mergePermendagriDpa(existing, incoming) {
  if (!existing || !Array.isArray(existing.program) || existing.program.length === 0) {
    return incoming;
  }

  const progMap = new Map();
  const makeKey = (kode, nama) => `${String(kode || '').trim().toLowerCase()}::${String(nama || '').trim().toLowerCase()}`;

  const addProgram = (prog) => {
    const pKey = makeKey(prog.kode, prog.nama);
    if (!progMap.has(pKey)) {
      progMap.set(pKey, { ...prog, kegiatan: [] });
    }
    const targetProg = progMap.get(pKey);
    const kegMap = new Map((targetProg.kegiatan || []).map((k) => [makeKey(k.kode, k.nama), k]));

    for (const keg of prog.kegiatan || []) {
      const kKey = makeKey(keg.kode, keg.nama);
      if (!kegMap.has(kKey)) {
        kegMap.set(kKey, { ...keg, sub_kegiatan: [] });
      }
      const targetKeg = kegMap.get(kKey);
      const subMap = new Map((targetKeg.sub_kegiatan || []).map((s) => [makeKey(s.kode, s.nama), s]));

      for (const sub of keg.sub_kegiatan || []) {
        subMap.set(makeKey(sub.kode, sub.nama), sub);
      }
      targetKeg.sub_kegiatan = Array.from(subMap.values());
    }
    targetProg.kegiatan = Array.from(kegMap.values());
  };

  for (const p of existing.program || []) addProgram(p);
  for (const p of incoming.program || []) addProgram(p);

  const mergedPrograms = Array.from(progMap.values());
  let totalSub = 0;
  for (const p of mergedPrograms) {
    for (const k of p.kegiatan || []) {
      totalSub += (k.sub_kegiatan || []).length;
    }
  }

  const warnings = Array.from(new Set([...(existing.peringatan || []), ...(incoming.peringatan || [])]));

  return {
    ...existing,
    ...incoming,
    program: mergedPrograms,
    total_formulir_sub_kegiatan: totalSub,
    peringatan: warnings,
  };
}

export default function DpaMasterUploadModal({ onClose, onSuccess, satkerId }) {
  const { user } = useAuth();
  const { activeYear, refreshFiscalYears } = useFiscalYear();
  const [file, setFile] = useState(null);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState(null);
  const [statusText, setStatusText] = useState('');

  const handleFileChange = (e) => {
    const f = e.target.files?.[0];
    if (f && f.name.toLowerCase().endsWith('.pdf')) {
      setFile(f);
      setError(null);
    } else if (f) {
      setError('Harap unggah file PDF dokumen DPA.');
    }
  };

  const handleUpload = async () => {
    if (!file) return;
    const year = activeYear;
    const targetSatker = satkerId || '67081';
    const fileHash = await computeFileSha256(file);
    if (fileHash) {
      const hashes = await getUploadedDpaHashes(targetSatker, year);
      const prevUpload = hashes[fileHash];
      if (prevUpload) {
        let hasSavedAccounts = true;
        try {
          const checkRes = await fetch(`/api/dpa/accounts?satker_id=${encodeURIComponent(targetSatker)}&tahun=${year}`);
          if (checkRes.ok) {
            const checkData = await checkRes.json();
            hasSavedAccounts = Number(checkData?.total || 0) > 0;
          }
        } catch {
          // If check fails, fall back to existing behavior
        }
        if (hasSavedAccounts) {
          const skipReupload = confirm(
            `File DPA ini identik dengan yang sudah pernah diunggah (${prevUpload.fileName || file.name}).\n\n` +
            `Klik OK untuk membatalkan upload ulang (data sudah tersimpan di Master DPA).\n` +
            `Klik Cancel jika tetap ingin memproses ulang PDF ini.`
          );
          if (skipReupload) {
            onClose?.();
            return;
          }
        }
      }
    }

    setIsParsing(true);
    setError(null);
    setStatusText('Mengekstrak DPA-SKPD (Permendagri 77/2020) per Sub Kegiatan...');

    try {
      let headers = {};
      try {
        let keys = null;
        if (satkerId) {
          const r = await fetch(`/api/settings/ocr_api_keys_satker_${satkerId}`);
          if (r.ok) {
            const d = await r.json();
            if (d.value) keys = JSON.parse(d.value);
          }
        }
        if (!keys) {
          const r = await fetch('/api/settings/ocr_api_keys');
          if (r.ok) {
            const d = await r.json();
            if (d.value) keys = JSON.parse(d.value);
          }
        }
        if (keys) {
          const order = ['gemini', 'groq', 'openai', 'anthropic', 'deepseek', 'mistral', 'cohere'];
          for (const p of order) {
            if (keys[p]) {
              headers['X-AI-Provider'] = p;
              headers['X-AI-Key'] = keys[p];
              break;
            }
          }
        }
      } catch {
        // Ignore AI key lookup error
      }

      if (!headers['X-AI-Key']) {
        throw new Error('AI API Key belum diatur. Silakan isi API Key (Gemini/Groq/OpenAI) di menu "Pemindai Dokumen (AI)" terlebih dahulu.');
      }

      const formData = new FormData();
      formData.append('file', file);

      const parseRes = await fetch('/api/dpa/parse-permendagri/async', {
        method: 'POST',
        headers,
        body: formData,
      });
      if (!parseRes.ok) {
        const errText = await parseRes.text();
        throw new Error(`Gagal parse DPA (${parseRes.status}): ${errText}`);
      }
      const jobInfo = await parseRes.json();
      const jobId = jobInfo?.job_id;
      if (!jobId) {
        throw new Error('Server tidak mengembalikan job_id untuk proses DPA.');
      }

      let parsed = null;
      const maxPolls = 200; // ~10 menit (interval 3 detik)
      for (let i = 0; i < maxPolls; i++) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        setStatusText(`Memproses DPA-SKPD dengan AI... (${(i + 1) * 3} detik)`);
        const statusRes = await fetch(`/api/dpa/parse-permendagri/status/${encodeURIComponent(jobId)}`);
        if (!statusRes.ok) {
          throw new Error(`Gagal memeriksa status parsing DPA (${statusRes.status}).`);
        }
        const statusData = await statusRes.json();
        if (statusData.status === 'completed') {
          parsed = statusData.result;
          break;
        }
        if (statusData.status === 'failed') {
          throw new Error(statusData.error || 'Gagal mengekstrak DPA Permendagri 77/2020.');
        }
      }
      if (!parsed) {
        throw new Error('Proses parsing DPA melebihi batas waktu (10 menit).');
      }
      if (!parsed.success || !Array.isArray(parsed.program) || parsed.program.length === 0) {
        throw new Error(parsed.detail || 'Tidak ditemukan formulir DPA Rincian Belanja SKPD pada file PDF tersebut.');
      }

      confirmOpdMismatchOrThrow({
        userDepartment: user?.department,
        detectedOpds: extractPermendagriOpds(parsed),
        docType: 'Master DPA',
      });

      setStatusText('Menggabungkan & menyimpan struktur hierarki Program/Kegiatan/Sub-Kegiatan...');
      const settingKey = `master_dpa_permendagri_${targetSatker}_${year}`;
      let existingPerm = null;
      try {
        const existingRes = await fetch(`/api/settings/${settingKey}`);
        if (existingRes.ok) {
          const existingData = await existingRes.json();
          if (existingData?.value) existingPerm = JSON.parse(existingData.value);
        }
      } catch {
        // Ignore if no existing setting
      }

      const mergedPerm = mergePermendagriDpa(existingPerm, {
        ...parsed,
        file_name: file.name,
        uploaded_at: new Date().toISOString(),
      });

      const settingRes = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: settingKey,
          value: JSON.stringify(mergedPerm),
        }),
      });
      if (!settingRes.ok) {
        throw new Error(`Gagal menyimpan struktur DPA (${settingRes.status})`);
      }

      // Flatten kode rekening 6-segmen (5.x.xx.xx.xxx.xxxxx) per Sub Kegiatan ke tabel dpa_accounts
      const sixSegRegex = /^5\.[12]\.\d{2}\.\d{2}\.\d{3}\.\d{5}$/;
      const accMap = new Map();
      for (const prog of parsed.program || []) {
        const progLabel = `${prog.kode || ''} - ${prog.nama || ''}`.replace(/^\s*-\s*|\s*-\s*$/g, '').trim();
        for (const keg of prog.kegiatan || []) {
          const kegLabel = `${keg.kode || ''} - ${keg.nama || ''}`.replace(/^\s*-\s*|\s*-\s*$/g, '').trim();
          for (const sub of keg.sub_kegiatan || []) {
            const subCode = String(sub.kode || '').trim();
            const subLabel = `${subCode} - ${sub.nama || ''}`.replace(/^\s*-\s*|\s*-\s*$/g, '').trim();
            for (const rek of sub.rekening || []) {
              const code = String(rek.kode || '').trim();
              if (!sixSegRegex.test(code)) continue;
              const items = [];
              let sumberDana = formatSumberDana(sub);
              for (const pkt of rek.paket || []) {
                if (!sumberDana && pkt?.sumber_dana) sumberDana = formatSumberDana(sub, pkt);
                for (const komp of pkt.komponen || []) {
                  for (const r of komp.rincian || []) {
                    const qtyMatch = String(r.koefisien_teks || '').match(/[\d.,]+/);
                    const parsedVol = Number(r.volume) || (qtyMatch ? parseFloat(qtyMatch[0].replace(',', '.')) : 1) || 1;
                    const hargaSatuan = Number(r.harga) || 0;
                    const hargaTotal = Number(r.jumlah) || (parsedVol * hargaSatuan);
                    const baseNama = (r.uraian || komp.nama || '-').trim();
                    const specStr = (r.spesifikasi || '').trim();
                    const fullNama = specStr && !baseNama.toLowerCase().includes(specStr.toLowerCase())
                      ? `${baseNama} (${specStr})`
                      : baseNama;
                    items.push({
                      no: items.length + 1,
                      nama: fullNama,
                      volume: parsedVol,
                      satuan: r.satuan || 'Paket',
                      harga_satuan: hargaSatuan,
                      harga_total: hargaTotal,
                    });
                  }
                }
              }
              const paguVal = Number(rek.jumlah) || 0;
              const mapKey = `${subCode}::${code}`;
              if (accMap.has(mapKey)) {
                const existing = accMap.get(mapKey);
                existing.pagu += paguVal;
                existing.items.push(...items);
              } else {
                accMap.set(mapKey, {
                  account: code,
                  name: rek.uraian || '-',
                  program: progLabel,
                  kegiatan: kegLabel,
                  sub_kegiatan: subLabel,
                  sumber_dana: sumberDana,
                  pagu: paguVal,
                  confidence: 100,
                  ocr_engine: headers['X-AI-Provider'] || 'ai',
                  pagu_method: 'permendagri_77_2020',
                  verified: true,
                  is_valid: true,
                  validation_reason: '',
                  items,
                });
              }
            }
          }
        }
      }

      const flattenedAccounts = Array.from(accMap.values());
      if (flattenedAccounts.length > 0) {
        setStatusText(`Menyimpan ${flattenedAccounts.length} rekening belanja (6 segmen) ke database...`);
        const saveRes = await fetch('/api/dpa/accounts/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            satker_id: targetSatker,
            tahun_anggaran: year,
            file_name: file.name,
            accounts: flattenedAccounts,
          }),
        });
        if (!saveRes.ok) {
          const errData = await saveRes.json().catch(() => ({}));
          throw new Error(errData.error || `Gagal menyimpan DPA (${saveRes.status})`);
        }
      }

      if (fileHash) {
        await recordUploadedDpaHash(targetSatker, year, fileHash, {
          fileName: file.name,
          accountsCount: flattenedAccounts.length,
        });
      }

      onSuccess?.(flattenedAccounts.length);
    } catch (err) {
      setError(err.message);
    } finally {
      setIsParsing(false);
      setStatusText('');
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-indigo-600" />
            <h3 className="font-bold text-slate-800">Upload DPA (Parsial Kegiatan / Induk)</h3>
          </div>
          <button onClick={onClose} disabled={isParsing} className="text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <p className="text-xs text-slate-500 leading-relaxed">
            Unggah dokumen PDF DPA (bisa <b>parsial per kegiatan/sub-kegiatan</b> maupun utuh). Nama Program, Kegiatan, Sub-Kegiatan, kode rekening, dan rincian akan <b>digabungkan (merge)</b> otomatis ke Master DPA Satker <b>{satkerId || '-'}</b> tanpa menimpa kegiatan lain.
          </p>

          <label className="block border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-xl p-6 text-center cursor-pointer transition-colors bg-slate-50/50">
            <UploadCloud className="w-10 h-10 text-indigo-500 mx-auto mb-2" />
            <div className="text-sm font-semibold text-slate-700">
              {file ? file.name : 'Klik untuk memilih file PDF DPA'}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">Format: PDF (.pdf)</div>
            <input type="file" accept=".pdf" onChange={handleFileChange} className="hidden" disabled={isParsing} />
          </label>

          {statusText && (
            <div className="flex items-center gap-2 text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl px-3 py-2.5">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{statusText}</span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isParsing}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-xl transition-colors"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleUpload}
            disabled={!file || isParsing}
            className="px-5 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl flex items-center gap-2 disabled:opacity-50"
          >
            {isParsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            {isParsing ? 'Memproses...' : 'Parse & Simpan Master DPA'}
          </button>
        </div>
      </div>
    </div>
  );
}
