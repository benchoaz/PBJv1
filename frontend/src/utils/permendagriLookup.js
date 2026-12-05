export function getSubKegiatanTotal(sub) {
  const explicit = Number(sub?.jumlah_anggaran_sub_kegiatan);
  if (explicit > 0) return explicit;
  return (sub?.rekening || []).reduce((sum, rek) => sum + (Number(rek?.jumlah) || 0), 0);
}

export function getKegiatanTotal(keg) {
  return (keg?.sub_kegiatan || []).reduce((sum, sub) => sum + getSubKegiatanTotal(sub), 0);
}

export function getProgramTotal(prog) {
  return (prog?.kegiatan || []).reduce((sum, keg) => sum + getKegiatanTotal(keg), 0);
}

export function computePermendagriTotals(parsedPerm) {
  if (!parsedPerm || !Array.isArray(parsedPerm.program)) {
    return { totalPagu: 0, totalSubKegiatan: 0, totalRekening: 0 };
  }
  let totalPagu = 0;
  let totalSubKegiatan = 0;
  let totalRekening = 0;
  for (const prog of parsedPerm.program) {
    totalPagu += getProgramTotal(prog);
    for (const keg of prog?.kegiatan || []) {
      const subs = keg?.sub_kegiatan || [];
      totalSubKegiatan += subs.length;
      for (const sub of subs) {
        totalRekening += (sub?.rekening || []).length;
      }
    }
  }
  return { totalPagu, totalSubKegiatan, totalRekening };
}

/**
 * Normalize Sumber Dana / Sumber Pendanaan from Permendagri 77/2020 sub_kegiatan or paket objects.
 */
export function formatSumberDana(sub, pkt = null) {
  if (pkt?.sumber_dana) return String(pkt.sumber_dana).trim();
  const sp = sub?.sumber_pendanaan;
  if (Array.isArray(sp)) {
    const joined = sp.map((s) => String(s || '').trim()).filter(Boolean).join(', ');
    if (joined) return joined;
  } else if (sp) {
    return String(sp).trim();
  }
  return sub?.sumber_dana ? String(sub.sumber_dana).trim() : '';
}

/**
 * Build lookup maps from a Permendagri 77/2020 DPA JSON tree and resolve
 * Program / Kegiatan / Sub-Kegiatan / Sumber Dana metadata for active accounts or selectedPack.
 */
export function buildPermendagriLookup(parsedPerm) {
  const byCode = {};
  const bySubCode = {};
  const bySubAndCode = {};
  if (!parsedPerm || !Array.isArray(parsedPerm.program)) {
    return { byCode, bySubCode, bySubAndCode };
  }

  for (const prog of parsedPerm.program) {
    for (const keg of prog?.kegiatan || []) {
      for (const sub of keg?.sub_kegiatan || []) {
        const subCode = String(sub?.kode || '').trim();
        const baseMeta = {
          nomor_program: prog?.kode || '',
          program: prog?.nama || '',
          nomor_kegiatan: keg?.kode || '',
          kegiatan: keg?.nama || '',
          nomor_sub_kegiatan: subCode,
          sub_kegiatan: sub?.nama || '',
          sumber_dana: formatSumberDana(sub),
        };
        if (subCode) {
          bySubCode[subCode] = baseMeta;
        }
        for (const rek of sub?.rekening || []) {
          const code = String(rek?.kode || '').trim();
          if (!code) continue;
          const firstPaket = (rek?.paket || [])[0];
          const meta = {
            ...baseMeta,
            sumber_dana: formatSumberDana(sub, firstPaket),
          };
          if (subCode) {
            bySubAndCode[`${subCode}::${code}`] = meta;
          }
          if (!byCode[code]) {
            byCode[code] = meta;
          }
        }
      }
    }
  }

  return { byCode, bySubCode, bySubAndCode };
}

export function resolvePermendagriMeta(parsedPerm, dpaAccounts = [], selectedPack = null) {
  const { byCode, bySubCode, bySubAndCode } = buildPermendagriLookup(parsedPerm);
  const makRaw = String(selectedPack?.mak || '').trim();
  const makSubMatch = makRaw.match(/^(\d\.\d{2}\.\d{2}\.\d\.\d{2}\.\d{4})/);
  const targetSub = makSubMatch ? makSubMatch[1] : '';

  for (const acc of dpaAccounts || []) {
    const code = String(acc?.account || acc?.kode_rekening || '').trim();
    const accSubMatch = String(acc?.sub_kegiatan || '').match(/^(\d\.\d{2}\.\d{2}\.\d\.\d{2}\.\d{4})/);
    const subCode = accSubMatch ? accSubMatch[1] : targetSub;
    if (code && subCode && bySubAndCode[`${subCode}::${code}`]) {
      return bySubAndCode[`${subCode}::${code}`];
    }
  }
  if (targetSub && bySubCode[targetSub]) {
    return bySubCode[targetSub];
  }
  for (const acc of dpaAccounts || []) {
    const code = String(acc?.account || acc?.kode_rekening || '').trim();
    if (code && byCode[code]) return byCode[code];
  }
  const linked = String(selectedPack?.linkedRekening || '').trim();
  if (linked && targetSub && bySubAndCode[`${targetSub}::${linked}`]) {
    return bySubAndCode[`${targetSub}::${linked}`];
  }
  if (linked && byCode[linked]) return byCode[linked];

  if (makRaw && byCode[makRaw]) return byCode[makRaw];
  if (makRaw && bySubCode[makRaw]) return bySubCode[makRaw];

  return null;
}
