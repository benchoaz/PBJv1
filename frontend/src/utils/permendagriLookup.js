/**
 * Build lookup maps from a Permendagri 77/2020 DPA JSON tree and resolve
 * Program / Kegiatan / Sub-Kegiatan / Sumber Dana metadata for active accounts or selectedPack.
 */
export function buildPermendagriLookup(parsedPerm) {
  const byCode = {};
  const bySubCode = {};
  if (!parsedPerm || !Array.isArray(parsedPerm.program)) {
    return { byCode, bySubCode };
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
          sumber_dana: sub?.sumber_dana || '',
        };
        if (subCode) {
          bySubCode[subCode] = baseMeta;
        }
        for (const rek of sub?.rekening || []) {
          const code = String(rek?.kode || '').trim();
          if (!code) continue;
          const firstPaket = (rek?.paket || [])[0];
          byCode[code] = {
            ...baseMeta,
            sumber_dana: firstPaket?.sumber_dana || baseMeta.sumber_dana || '',
          };
        }
      }
    }
  }

  return { byCode, bySubCode };
}

export function resolvePermendagriMeta(parsedPerm, dpaAccounts = [], selectedPack = null) {
  const { byCode, bySubCode } = buildPermendagriLookup(parsedPerm);
  for (const acc of dpaAccounts || []) {
    const code = String(acc?.account || acc?.kode_rekening || '').trim();
    if (code && byCode[code]) return byCode[code];
  }
  const linked = String(selectedPack?.linkedRekening || '').trim();
  if (linked && byCode[linked]) return byCode[linked];

  const mak = String(selectedPack?.mak || '').trim();
  if (mak && byCode[mak]) return byCode[mak];
  if (mak && bySubCode[mak]) return bySubCode[mak];

  return null;
}
