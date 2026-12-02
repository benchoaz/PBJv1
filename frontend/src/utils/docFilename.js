/**
 * Membersihkan string agar HANYA mengandung huruf (a-z, A-Z), angka (0-9),
 * tanda minus (-), dan garis bawah (_).
 */
export function sanitizeStrictFilename(str, maxLength = 0) {
  let clean = String(str || '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[\\/:*?"<>|.,;()[\]{}]+/g, '-')
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/_+/g, '_')
    .replace(/^[-_]+|[-_]+$/g, '');

  if (maxLength > 0 && clean.length > maxLength) {
    clean = clean.slice(0, maxLength).replace(/[-_]+$/g, '');
  }
  return clean;
}

/**
 * Menghasilkan nama file yang aman (hanya huruf, angka, '-' dan '_')
 * berdasarkan jenis dokumen dan nomor surat yang sedang aktif.
 * Contoh: "Nota_Dinas_000-3-1-038-ND-KEC-BESUK-2026"
 */
export function buildDocumentFilename(activeDocPreview, packageMetadata = {}, docSettings = {}) {
  const labelMap = {
    dpp: 'DPP',
    nd: 'Nota_Dinas',
    bahp: 'BAHP',
    spk: 'SPK',
    skp: 'SKP',
    hps: 'Penetapan_HPS',
  };

  const docLabel = sanitizeStrictFilename(labelMap[activeDocPreview] || `Dokumen_${activeDocPreview || 'PBJ'}`) || 'Dokumen';
  const nomorBase = docSettings?.formatNomorSurat || '027/{nomor}/BPBJ/2026';

  const nomorMap = {
    dpp: packageMetadata?.nomor_dpp || '',
    nd: packageMetadata?.nomor_nd || nomorBase.replace('{nomor}', '011/ND'),
    bahp: packageMetadata?.nomor_bahp || '',
    spk: packageMetadata?.nomor_spk || '',
    skp: packageMetadata?.nomor_skp || '',
    hps: nomorBase.replace('{nomor}', '014/HPS'),
  };

  const rawNomor = (nomorMap[activeDocPreview] || '').trim();
  // Abaikan placeholder seperti "[Menunggu ...]" atau "...."
  const isValidNomor = rawNomor && !rawNomor.startsWith('[') && !/^\.+$/.test(rawNomor);

  if (!isValidNomor) {
    return docLabel;
  }

  const safeNomor = sanitizeStrictFilename(rawNomor);
  return safeNomor ? `${docLabel}_${safeNomor}` : docLabel;
}

/**
 * Mencetak dokumen dengan mengatur document.title sementara agar dialog "Simpan sebagai PDF"
 * otomatis menyarankan nama file sesuai nama dokumen & nomor surat.
 */
export function printWithDocumentTitle(filename) {
  const prevTitle = document.title;
  document.title = filename;

  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    document.title = prevTitle;
    window.removeEventListener('afterprint', restore);
  };

  window.addEventListener('afterprint', restore);
  window.print();
  // Fallback jika browser tidak memicu afterprint
  setTimeout(restore, 1500);
}
