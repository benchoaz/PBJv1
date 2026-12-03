import React, { useState, useEffect } from 'react';
import { MapPin, CheckCircle2, AlertTriangle, ShieldAlert, ChevronDown, ChevronUp, Edit3 } from 'lucide-react';

const dssCache = new Map();

export default function VendorDistanceBadge({
  vendorName,
  vendorLink = '',
  postalCode = '',
  province = '',
  subdistrict = '',
  vendorType = '',
  itemName = '',
  targetLocation = 'Kab. Probolinggo',
  comparators = [],
}) {
  const [evalData, setEvalData] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [saving, setSaving] = useState(false);

  const cleanVendor = (vendorName || '').trim();
  const skip = !cleanVendor || ['TIDAK TERSEDIA', 'TIDAK DITEMUKAN', 'PENYEDIA INAPROC'].includes(cleanVendor.toUpperCase());

  const cacheKey = `${cleanVendor}|${postalCode}|${province}|${subdistrict}|${itemName}|${targetLocation}|${comparators.length}`;

  const evaluate = async (forceRefresh = false, overrideSubdistrict = '', overridePostal = '') => {
    if (skip) return;
    if (!forceRefresh && dssCache.has(cacheKey)) {
      setEvalData(dssCache.get(cacheKey));
      return;
    }

    const vendorsPayload = [
      {
        vendor_name: cleanVendor,
        vendor_link: vendorLink || '',
        postal_code: overridePostal || postalCode || '',
        province: province || '',
        subdistrict: overrideSubdistrict || subdistrict || '',
        vendor_type: vendorType || '',
      },
      ...(Array.isArray(comparators) ? comparators : [])
        .filter(c => c && (c.vendor || c.vendor_name))
        .map(c => ({
          vendor_name: c.vendor || c.vendor_name,
          postal_code: c.vendorPostalCode || c.postal_code || '',
          province: c.vendorProvince || c.province || '',
          subdistrict: c.location || c.subdistrict || '',
          vendor_type: c.vendorType || '',
        })),
    ];

    try {
      const res = await fetch('/api/dss/evaluate-distance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target_location: targetLocation || 'Kab. Probolinggo',
          item_name: itemName || '',
          vendors: vendorsPayload,
        }),
      });
      if (!res.ok) return;
      const json = await res.json();
      const first = json?.results?.[0];
      if (first) {
        dssCache.set(cacheKey, first);
        setEvalData(first);
      }
    } catch {
      // Silent fail if backend unavailable
    }
  };

  useEffect(() => {
    evaluate();
  }, [cacheKey]);

  if (skip || !evalData) return null;

  const handleSaveManual = async (e) => {
    e.preventDefault();
    const val = manualInput.trim();
    if (!val) return;
    setSaving(true);
    const isPostal = /^\d{5}$/.test(val);
    try {
      await fetch('/api/vendor-locations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendor_name: cleanVendor,
          postal_code: isPostal ? val : '',
          subdistrict: isPostal ? '' : val,
        }),
      });
      dssCache.delete(cacheKey);
      await evaluate(true, isPostal ? '' : val, isPostal ? val : '');
      setEditing(false);
      setManualInput('');
    } finally {
      setSaving(false);
    }
  };

  const styles = {
    SANGAT_DIREKOMENDASIKAN: {
      badge: 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700 shadow-xs',
      box: 'bg-emerald-50 border-emerald-300 text-emerald-950',
      Icon: CheckCircle2,
    },
    DIREKOMENDASIKAN: {
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100',
      box: 'bg-emerald-50/70 border-emerald-200 text-emerald-900',
      Icon: CheckCircle2,
    },
    PERLU_JUSTIFIKASI_EKSTRA: {
      badge: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100',
      box: 'bg-amber-50/70 border-amber-200 text-amber-900',
      Icon: AlertTriangle,
    },
    RISIKO_TINGGI: {
      badge: 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100',
      box: 'bg-rose-50/70 border-rose-200 text-rose-900',
      Icon: ShieldAlert,
    },
    DATA_LOKASI_BELUM_LENGKAP: {
      badge: 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200',
      box: 'bg-slate-50 border-slate-200 text-slate-700',
      Icon: MapPin,
    },
  };

  const cfg = styles[evalData.status] || styles.DATA_LOKASI_BELUM_LENGKAP;
  const Icon = cfg.Icon;

  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={() => setExpanded(v => !v)}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${cfg.badge}`}
        title="Klik untuk detail analisis jarak & logistik DSS"
      >
        <Icon className="w-3 h-3 shrink-0" />
        <span>{evalData.title}</span>
        {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
      </button>

      {expanded && (
        <div className={`mt-1.5 p-2.5 rounded-lg border text-xs space-y-1 ${cfg.box}`}>
          <div className="flex items-center justify-between gap-2 font-semibold">
            <span>
              Asal: {evalData.vendor_region}
              {evalData.postal_code ? ` (${evalData.postal_code})` : ''}
              {' → '}
              Tujuan: {evalData.target_region}
            </span>
            <button
              type="button"
              onClick={() => setEditing(v => !v)}
              className="inline-flex items-center gap-1 text-[11px] underline opacity-80 hover:opacity-100"
            >
              <Edit3 className="w-3 h-3" />
              Ubah Lokasi
            </button>
          </div>
          <p className="leading-relaxed">{evalData.summary}</p>
          <p className="text-[11px] opacity-90">
            <strong>Saran PP/PPK:</strong> {evalData.recommendation}
          </p>

          {editing && (
            <form onSubmit={handleSaveManual} className="pt-1.5 flex items-center gap-1.5">
              <input
                type="text"
                value={manualInput}
                onChange={e => setManualInput(e.target.value)}
                placeholder="Isi Kode Pos (67283) atau Kecamatan/Kota"
                className="flex-1 px-2 py-1 text-xs bg-white border border-slate-300 rounded text-slate-800"
              />
              <button
                type="submit"
                disabled={saving}
                className="px-2.5 py-1 text-xs font-semibold bg-slate-800 text-white rounded hover:bg-slate-700 disabled:opacity-50"
              >
                {saving ? '...' : 'Simpan'}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
