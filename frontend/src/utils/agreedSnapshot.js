import { calculateLineTotalInaproc } from './ppnDetector';

const LOCKED_OR_AGREED_STATUSES = new Set([
  'Final',
  'Terkirim ke PP',
  'Disetujui PP',
  'Menunggu TTD PPK',
  'Menunggu Arsip Inaproc',
  'Selesai',
  'Selesai (Arsip Lengkap)',
  'Selesai (Arsip Belum Lengkap)',
  'Selesai (Adendum)',
  'Verifikasi Adendum oleh PP',
  'Adendum Disetujui PP',
]);

export function isAgreedOrLockedStatus(status) {
  if (!status) return false;
  return LOCKED_OR_AGREED_STATUSES.has(status) || String(status).startsWith('Selesai');
}

/**
 * Compute negotiated total from a description-like object (either live parsedData or an agreedSnapshot).
 */
export function computeNegotiatedFromData(data = {}) {
  const negMap = data.negotiatedPrices || {};
  const beforeTaxMap = data.negotiatedBeforeTaxPrices || {};
  const exemptMap = data.ppnExemptItems || {};
  const noSirup = data?.selectedPack?.noSirup;

  const rincianList = [];
  if (data.dpaRincian) {
    const preferredKey =
      (data?.selectedPack?.linkedRekening && data.dpaRincian[data.selectedPack.linkedRekening] ? data.selectedPack.linkedRekening : null) ||
      (data?.selectedPack?.mak && data.dpaRincian[data.selectedPack.mak] ? data.selectedPack.mak : null) ||
      (noSirup && data.dpaRincian[`nosirup_${noSirup}`] ? `nosirup_${noSirup}` : null);

    if (preferredKey && Array.isArray(data.dpaRincian[preferredKey])) {
      rincianList.push(...data.dpaRincian[preferredKey]);
    } else {
      Object.values(data.dpaRincian).forEach((arr) => {
        if (Array.isArray(arr)) rincianList.push(...arr);
      });
    }
  }

  const parseQtyVal = (val) => {
    if (val === '' || val === null || val === undefined) return 0;
    const n = parseFloat(val);
    return isNaN(n) ? 0 : Math.max(0, n);
  };

  const findQtyForName = (itemName) => {
    const target = (itemName || '').toLowerCase();
    const match = rincianList.find((r) => {
      const rName = (r.nama || r.name || '').toLowerCase();
      return rName && (rName === target || target.includes(rName) || rName.includes(target));
    });
    if (!match) return rincianList.length === 0 ? 1 : 0;
    if (match.qty !== undefined) return parseQtyVal(match.qty);
    if (match.volume !== undefined) return parseQtyVal(match.volume);
    return 0;
  };

  const activeItems =
    Array.isArray(data.items) && data.items.length > 0
      ? data.items.map((it) => ({
          name: it.name,
          qty: it.qty !== undefined ? parseQtyVal(it.qty) : parseQtyVal(it.volume),
          fallbackPrice: parseFloat(it.price || 0) || 0,
        }))
      : Array.isArray(data?.surveyData?.products) && data.surveyData.products.length > 0
        ? data.surveyData.products.map((p) => ({
            name: p.name,
            qty: findQtyForName(p.name),
            fallbackPrice: parseFloat((data.hpsPrices && data.hpsPrices[p.name]) || p.price || 0) || 0,
          }))
        : [];

  let negotiatedTotal = 0;
  let hasNegotiated = false;

  activeItems.forEach((it) => {
    if (it.qty <= 0) return;

    const hasBeforeTax = beforeTaxMap[it.name] !== undefined && beforeTaxMap[it.name] !== null;
    if (hasBeforeTax) {
      const ppnEntry = exemptMap[it.name];
      const isExempt = typeof ppnEntry === 'object' ? Boolean(ppnEntry?.isExempt) : Boolean(ppnEntry);
      hasNegotiated = true;
      negotiatedTotal += calculateLineTotalInaproc(beforeTaxMap[it.name], it.qty, isExempt).grandTotal;
      return;
    }

    const negPrice = parseFloat(negMap[it.name]);
    if (!isNaN(negPrice) && negPrice > 0) {
      hasNegotiated = true;
      negotiatedTotal += it.qty * negPrice;
    } else {
      negotiatedTotal += it.qty * it.fallbackPrice;
    }
  });

  return {
    negotiatedTotal: hasNegotiated ? negotiatedTotal : 0,
    hasNegotiated,
  };
}

/**
 * Build an immutable snapshot of the agreed prices/items at the moment the user clicks "Sepakat / Setujui"
 * or locks/completes/unlocks a previously agreed package.
 */
export function buildAgreedSnapshot({
  hpsValue = '',
  hpsPrices = {},
  negotiatedPrices = {},
  negotiatedBeforeTaxPrices = {},
  ppnExemptItems = {},
  items = [],
  dpaRincian = {},
  surveyData = null,
  selectedPack = null,
  agreedTotal = null,
  hpsTotal = null,
  previousStatus = null,
}) {
  const computed = computeNegotiatedFromData({
    hpsPrices,
    negotiatedPrices,
    negotiatedBeforeTaxPrices,
    ppnExemptItems,
    items,
    dpaRincian,
    surveyData,
    selectedPack,
  });

  const parsedHps = hpsTotal !== null && hpsTotal !== undefined
    ? Number(hpsTotal) || 0
    : (parseFloat(hpsValue || 0) || 0);

  const finalAgreedTotal = agreedTotal !== null && agreedTotal !== undefined
    ? Number(agreedTotal) || 0
    : (computed.hasNegotiated ? computed.negotiatedTotal : parsedHps);

  return {
    agreedAt: new Date().toISOString(),
    previousStatus: previousStatus || undefined,
    hpsValue: parsedHps.toString(),
    hpsTotal: parsedHps,
    agreedTotal: finalAgreedTotal,
    hpsPrices: { ...(hpsPrices || {}) },
    negotiatedPrices: { ...(negotiatedPrices || {}) },
    negotiatedBeforeTaxPrices: { ...(negotiatedBeforeTaxPrices || {}) },
    ppnExemptItems: { ...(ppnExemptItems || {}) },
    items: Array.isArray(items) ? items.map((it) => ({ ...it })) : [],
  };
}

/**
 * Ensure a project's description JSON preserves an agreedSnapshot before unlocking to Draft.
 */
export function ensureAgreedSnapshotOnUnlock(parsedDesc = {}, currentStatus = '') {
  if (parsedDesc && parsedDesc.agreedSnapshot) {
    return {
      ...parsedDesc,
      status: 'Draft',
      agreedSnapshot: {
        ...parsedDesc.agreedSnapshot,
        previousStatus: parsedDesc.agreedSnapshot.previousStatus || currentStatus || undefined,
      },
    };
  }

  const snapshot = buildAgreedSnapshot({
    hpsValue: parsedDesc.hpsValue,
    hpsPrices: parsedDesc.hpsPrices,
    negotiatedPrices: parsedDesc.negotiatedPrices,
    negotiatedBeforeTaxPrices: parsedDesc.negotiatedBeforeTaxPrices,
    ppnExemptItems: parsedDesc.ppnExemptItems,
    items: parsedDesc.items,
    dpaRincian: parsedDesc.dpaRincian,
    surveyData: parsedDesc.surveyData,
    selectedPack: parsedDesc.selectedPack,
    previousStatus: currentStatus,
  });

  return {
    ...parsedDesc,
    status: 'Draft',
    agreedSnapshot: snapshot,
  };
}
