const STOP_WORDS = new Set([
  'dinas', 'badan', 'kantor', 'bagian', 'sekretariat', 'pemerintah',
  'daerah', 'kabupaten', 'kota', 'provinsi', 'probolinggo', 'unit',
  'kerja', 'skpd', 'opd', 'satker', 'dan', 'atau', 'di', 'pada', 'yang',
]);

function normalizeOpdTokens(text) {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/^\s*[\d.]+\s*[-–]\s*/, '') // strip SIPD prefix like "7.01.0.00.0.00.16.0000 - "
    .replace(/[^a-z0-9\s]/g, ' ');
  return cleaned
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

export function extractPermendagriOpds(parsedPerm) {
  const opds = [];
  for (const prog of parsedPerm?.program || []) {
    for (const keg of prog?.kegiatan || []) {
      const h = keg?.header || {};
      if (h.organisasi) opds.push(String(h.organisasi).trim());
      if (h.unit) opds.push(String(h.unit).trim());
    }
  }
  return Array.from(new Set(opds.filter(Boolean)));
}

export function checkOpdMismatch({ userDepartment, detectedOpds = [] }) {
  const dept = String(userDepartment || '').trim();
  const candidates = (Array.isArray(detectedOpds) ? detectedOpds : [detectedOpds])
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  if (!dept || candidates.length === 0) {
    return { isMismatch: false, detectedOpd: candidates[0] || '', userDepartment: dept };
  }

  const userTokens = normalizeOpdTokens(dept);
  if (userTokens.length === 0) {
    return { isMismatch: false, detectedOpd: candidates[0] || '', userDepartment: dept };
  }

  // Match if at least one candidate OPD shares all core tokens (or >=1 distinct non-generic token like "besuk")
  const hasMatch = candidates.some((cand) => {
    const candLower = cand.toLowerCase();
    const candTokens = new Set(normalizeOpdTokens(cand));
    return userTokens.every((t) => candTokens.has(t) || candLower.includes(t));
  });

  return {
    isMismatch: !hasMatch,
    detectedOpd: candidates[0] || '',
    userDepartment: dept,
  };
}

export function confirmOpdMismatchOrThrow({ userDepartment, detectedOpds, docType = 'DPA' }) {
  const { isMismatch, detectedOpd, userDepartment: dept } = checkOpdMismatch({
    userDepartment,
    detectedOpds,
  });
  if (!isMismatch) return;

  const proceed = window.confirm(
    `⚠️ PERINGATAN SALAH UPLOAD OPD (${docType})!\n\n` +
    `Dokumen yang Anda unggah terdeteksi milik:\n"${detectedOpd}"\n\n` +
    `Sedangkan akun Anda terdaftar pada OPD:\n"${dept}"\n\n` +
    `Klik CANCEL untuk membatalkan agar data OPD lain tidak masuk ke Satker Anda.\n` +
    `Klik OK hanya jika Anda yakin tetap ingin melanjutkan.`
  );
  if (!proceed) {
    throw new Error(`Upload ${docType} dibatalkan: dokumen terdeteksi milik "${detectedOpd}", bukan "${dept}".`);
  }
}
