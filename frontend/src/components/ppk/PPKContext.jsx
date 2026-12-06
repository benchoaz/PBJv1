import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useFiscalYear } from '../../hooks/useFiscalYear';
import { getDefaultWaktuForPackage } from '../../config/procurementTimeConfig';
import { resolvePermendagriMeta } from '../../utils/permendagriLookup';

const PPKContext = createContext();

export function usePPK() {
  return useContext(PPKContext);
}

export function PPKProvider({ children }) {
  const { user: currentUser } = useAuth();
  const { activeYear } = useFiscalYear();
  
  // -- State declarations from ProcurementPreparation --
  const buildDefaultDocSettings = (u, activeDeptName) => {
    const deptName = activeDeptName || String(u?.department || '').split(',')[0].trim();
    return {
      showKop: true,
      logoType: 'pemda',
      namaPemda: (u?.perangkatDaerah || 'PEMERINTAH DAERAH KABUPATEN PROBOLINGGO').toUpperCase(),
      namaInstansi: deptName ? deptName.toUpperCase() : 'PENGADAAN BARANG/JASA',
      alamatLengkap: 'Alamat kantor OPD belum diatur — silakan lengkapi di menu Template Surat > Kop & Margin',
      paperSize: 'A4',
      marginTop: 20,
      marginBottom: 25,
      marginLeft: 30,
      marginRight: 20,
      fontFamily: 'Arial',
      fontSize: '12pt',
      lineHeight: '1.15',
      formatNomorSurat: `027/{nomor}/PBJ/${activeYear}`,
      customLogo: null
    };
  };

  const [docSettings, setDocSettings] = useState(() => {
    const defaultSettings = buildDefaultDocSettings(currentUser);
    const saved = localStorage.getItem('pbj_doc_settings');
    const savedSatker = localStorage.getItem('pbj_doc_settings_satker');
    const initSatker = localStorage.getItem('pbj_satker_id') || String(currentUser?.idSatker || '').split(',')[0].trim();
    if (saved && savedSatker && savedSatker === initSatker) {
      const parsed = JSON.parse(saved);
      parsed.showKop = true;
      const finalSettings = { ...defaultSettings, ...parsed };
      if (!finalSettings.namaPemda?.trim()) finalSettings.namaPemda = defaultSettings.namaPemda;
      if (!finalSettings.namaInstansi?.trim()) finalSettings.namaInstansi = defaultSettings.namaInstansi;
      if (!finalSettings.alamatLengkap?.trim()) finalSettings.alamatLengkap = defaultSettings.alamatLengkap;
      return finalSettings;
    }
    return defaultSettings;
  });

  const [step, setStep] = useState(() => parseInt(localStorage.getItem('pbj_step') || '1'));
  const [dpaName, setDpaName] = useState(() => localStorage.getItem('pbj_dpa_name') || null);
  
  // Parse multi-satker (comma-separated) into [{ id, name }]
  const parseAvailableSatkers = (u) => {
    const rawIds = String(u?.idSatker || '').split(',').map(s => s.trim()).filter(Boolean);
    const rawNames = String(u?.department || '').split(',').map(s => s.trim()).filter(Boolean);
    return rawIds.map((rawId, idx) => {
      const id = rawId === '67881' ? '67081' : rawId;
      return {
        id,
        name: rawNames[idx] || rawNames[0] || `Satker #${id}`
      };
    });
  };

  const availableSatkers = parseAvailableSatkers(currentUser);

  const getEffectiveSatkerId = (u) => {
    const list = parseAvailableSatkers(u);
    if (list.length > 0) return list[0].id;
    return '67081';
  };
  const [satkerId, setSatkerId] = useState(() => {
    let saved = localStorage.getItem('pbj_satker_id');
    if (saved === '67881') saved = '67081';
    if (saved && !saved.includes(',')) return saved;
    return getEffectiveSatkerId(currentUser);
  });

  // Auto-update satkerId when currentUser changes; allow switching within availableSatkers
  useEffect(() => {
    if (currentUser) {
      const list = parseAvailableSatkers(currentUser);
      const allowedIds = list.map(s => s.id);
      if (allowedIds.length > 0 && !allowedIds.includes(satkerId)) {
        const nextId = allowedIds[0];
        setSatkerId(nextId);
        localStorage.setItem('pbj_satker_id', nextId);
      }
    }
  }, [currentUser]);

  const [scrapedData, setScrapedData] = useState(() => { const s = localStorage.getItem('pbj_scraped_data'); return s ? JSON.parse(s) : []; });
  const [selectedPack, setSelectedPack] = useState(() => {
    const s = localStorage.getItem('pbj_selected_pack');
    if (!s) return null;
    try {
      const p = JSON.parse(s);
      if (p && p.noSirup && p.noSirup.includes('.')) {
        p.mak = p.mak || p.noSirup;
        p.noSirup = '';
      }
      return p;
    } catch (e) {
      return null;
    }
  });
  const [detailModalPack, setDetailModalPack] = useState(null);
  const [rincianModal, setRincianModal] = useState(null);
  const [hpsValue, setHpsValue] = useState(() => localStorage.getItem('pbj_hps_value') || '');
  const [isHpsExemptSelected, setIsHpsExemptSelected] = useState(() => localStorage.getItem('pbj_hps_exempt_selected') === 'true');
  const [hpsPrices, setHpsPrices] = useState(() => { const s = localStorage.getItem('pbj_hps_prices'); return s ? JSON.parse(s) : {}; });
  const [negotiatedPrices, setNegotiatedPrices] = useState(() => { const s = localStorage.getItem('pbj_negotiated_prices'); return s ? JSON.parse(s) : {}; });
  const [negotiatedBeforeTaxPrices, setNegotiatedBeforeTaxPrices] = useState(() => { const s = localStorage.getItem('pbj_negotiated_before_tax_prices'); return s ? JSON.parse(s) : {}; });
  const [ppnExemptItems, setPpnExemptItems] = useState(() => { const s = localStorage.getItem('pbj_ppn_exempt_items'); return s ? JSON.parse(s) : {}; });
  const [agreedSnapshot, setAgreedSnapshotState] = useState(() => {
    const s = localStorage.getItem('pbj_agreed_snapshot');
    if (!s) return null;
    try { return JSON.parse(s); } catch (e) { return null; }
  });
  const agreedSnapshotRef = useRef(agreedSnapshot);
  const setAgreedSnapshot = useCallback((val) => {
    setAgreedSnapshotState(prev => {
      const next = typeof val === 'function' ? val(prev) : val;
      agreedSnapshotRef.current = next;
      return next;
    });
  }, []);
  const [techSpecs, setTechSpecs] = useState(() => localStorage.getItem('pbj_tech_specs') || '');
  const [dppSpecs, setDppSpecs] = useState(() => {
    const s = localStorage.getItem('pbj_dpp_specs');
    const base = {
      waktu: '1 (Satu) hari kerja',
      tempat: '',
      spesifikasiLayanan: '',
      justifikasiMerek: '',
      metodePemilihan: 'Negosiasi Harga',
      ketentuanBAST: 'Penyelesaian paket pengadaan dan pencairan pembayaran 100% (seratus persen) dilaksanakan setelah seluruh hasil pekerjaan diterima dengan baik serta ditandatangani Berita Acara Serah Terima (BAST) oleh Pejabat Pembuat Komitmen (PPK).',
      jenisPemeliharaan: 'kendaraan',
      maintenanceObjects: [],
      maintenanceParams: {},
      maintenanceHpsItems: []
    };
    if (!s) return base;
    try {
      const parsed = JSON.parse(s);
      return { ...base, ...parsed, jenisPemeliharaan: parsed.jenisPemeliharaan || 'kendaraan' };
    } catch (e) {
      return base;
    }
  });
  const [packageMetadata, setPackageMetadata] = useState(() => { 
    const s = localStorage.getItem('pbj_package_metadata'); 
    return s ? JSON.parse(s) : { 
      lokasi_pekerjaan: '', 
      waktu_penyelesaian: '14 (empat belas) hari kalender', 
      program: '', 
      kegiatan: '', 
      sub_kegiatan: '', 
      nomor_dpp: '',
      tanggal_dpp: '',
      nomor_nd: '',
      tanggal_nd: '',
      nomor_bahp: '',
      tanggal_bahp: '',
      id_rup: ''
    }; 
  });
  const [selectedTplId, setSelectedTplId] = useState(() => localStorage.getItem('pbj_selected_tpl_id') || '');
  const [selectedNdTplId, setSelectedNdTplId] = useState(() => localStorage.getItem('pbj_selected_nd_tpl_id') || '');
  const [matchedDpaTypes, setMatchedDpaTypes] = useState(() => { const s = localStorage.getItem('pbj_matched_dpa_types'); return s ? JSON.parse(s) : []; });
  const [dpaAccounts, setDpaAccounts] = useState(() => { const s = localStorage.getItem('pbj_dpa_accounts'); return s ? JSON.parse(s) : []; });
  const [dpaRincian, setDpaRincian] = useState(() => { const s = localStorage.getItem('pbj_dpa_rincian'); return s ? JSON.parse(s) : {}; });
  const [sirupPackagesState, setSirupPackagesState] = useState(() => { 
    try {
      const s = localStorage.getItem('pbj_sirup_packages'); 
      return s ? JSON.parse(s) : []; 
    } catch(e) { return []; }
  });

  const sirupPackages = sirupPackagesState;
  const setSirupPackages = (newVal) => {
    let resolvedVal = typeof newVal === 'function' ? newVal(sirupPackagesState) : newVal;
    window.__sirupLog = window.__sirupLog || [];
    window.__sirupLog.push({
      time: new Date().toISOString(),
      len: resolvedVal?.length,
      trace: new Error().stack
    });
    setSirupPackagesState(newVal);
  };
  const [namaAcara, setNamaAcara] = useState(() => localStorage.getItem('pbj_nama_acara') || '');
  const [tanggalSurat, setTanggalSurat] = useState(() => localStorage.getItem('pbj_tanggal_surat') || new Date().toISOString().split('T')[0]);
  const [comparisons, setComparisons] = useState(() => { const s = localStorage.getItem('pbj_comparisons'); return s ? JSON.parse(s) : {}; });
  const [justifications, setJustifications] = useState(() => { const s = localStorage.getItem('pbj_justifications'); return s ? JSON.parse(s) : {}; });
  const [autoComparator, setAutoComparator] = useState(() => localStorage.getItem('pbj_auto_comparator') === 'true');
  
  // Loading & save states
  const [isUpdating, setIsUpdating] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'error'
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const [surveyLoading, setSurveyLoading] = useState(false);
  const [surveyData, setSurveyData] = useState(() => { const s = localStorage.getItem('pbj_survey_data'); return s ? JSON.parse(s) : null; });
  const [surveyLogs, setSurveyLogs] = useState([]);
  const [aiError, setAiError] = useState('');
  const [activeDocPreview, setActiveDocPreview] = useState(null);

  // Sync settings from backend for cross-device persistence
  useEffect(() => {
    if (!satkerId) return;
    const activeSatkerObj = availableSatkers.find(s => s.id === satkerId);
    const defaults = buildDefaultDocSettings(currentUser, activeSatkerObj?.name);
    const fetchBackendSettings = async () => {
      try {
        let loadedDoc = false;
        const resDoc = await fetch(`/api/settings/doc_settings_satker_${satkerId}`);
        if (resDoc.ok) {
          const data = await resDoc.json();
          if (data && data.value) {
            const parsed = JSON.parse(data.value);
            const merged = { ...defaults, ...parsed, showKop: true };
            setDocSettings(merged);
            localStorage.setItem('pbj_doc_settings', JSON.stringify(merged));
            localStorage.setItem('pbj_doc_settings_satker', satkerId);
            loadedDoc = true;
          }
        }
        if (!loadedDoc) {
          setDocSettings(defaults);
          localStorage.setItem('pbj_doc_settings', JSON.stringify(defaults));
          localStorage.setItem('pbj_doc_settings_satker', satkerId);
        }
        
        const resTpl = await fetch(`/api/settings/templates_satker_${satkerId}`);
        if (resTpl.ok) {
          const data = await resTpl.json();
          if (data && data.value) {
            const parsed = JSON.parse(data.value);
            if (Array.isArray(parsed) && parsed.length > 0) {
              localStorage.setItem('pbj_templates', data.value);
              localStorage.setItem('pbj_templates_satker', satkerId);
            }
          }
        }
      } catch (e) {
        console.error('Failed to sync settings from backend', e);
      }
    };
    fetchBackendSettings();
  }, [satkerId]);

  // Load state and Project tracking
  const [currentProjectIdState, setCurrentProjectIdState] = useState(() => localStorage.getItem('pbj_current_project_id') || null);
  const currentProjectIdRef = useRef(localStorage.getItem('pbj_current_project_id') || null);
  const isSavingRef = useRef(false);

  const setCurrentProjectId = (id) => {
    currentProjectIdRef.current = id;
    setCurrentProjectIdState(id);
  };

  const currentProjectId = currentProjectIdState;
  const [status, setStatus] = useState(() => localStorage.getItem('pbj_status') || 'Draft');

  // Persist effects
  useEffect(() => { if (currentProjectId) localStorage.setItem('pbj_current_project_id', currentProjectId); else localStorage.removeItem('pbj_current_project_id'); }, [currentProjectId]);
  useEffect(() => { localStorage.setItem('pbj_status', status); }, [status]);
  useEffect(() => { localStorage.setItem('pbj_step', step.toString()); }, [step]);
  useEffect(() => { if (dpaName) localStorage.setItem('pbj_dpa_name', dpaName); else localStorage.removeItem('pbj_dpa_name'); }, [dpaName]);
  useEffect(() => {
    if (satkerId) {
      localStorage.setItem('pbj_satker_id', satkerId);
      const cachedSatker = localStorage.getItem('pbj_sirup_packages_satker');
      if (cachedSatker && cachedSatker !== satkerId) {
        setSirupPackagesState([]);
        localStorage.removeItem('pbj_sirup_packages');
      }
      localStorage.setItem('pbj_sirup_packages_satker', satkerId);
    }
  }, [satkerId]);
  useEffect(() => { localStorage.setItem('pbj_doc_settings', JSON.stringify(docSettings)); }, [docSettings]);
  useEffect(() => { localStorage.setItem('pbj_scraped_data', JSON.stringify(scrapedData)); }, [scrapedData]);
  useEffect(() => { if (selectedPack) localStorage.setItem('pbj_selected_pack', JSON.stringify(selectedPack)); else localStorage.removeItem('pbj_selected_pack'); }, [selectedPack]);
  useEffect(() => { localStorage.setItem('pbj_hps_exempt_selected', isHpsExemptSelected.toString()); }, [isHpsExemptSelected]);
  useEffect(() => { localStorage.setItem('pbj_selected_tpl_id', selectedTplId); }, [selectedTplId]);
  useEffect(() => { localStorage.setItem('pbj_selected_nd_tpl_id', selectedNdTplId); }, [selectedNdTplId]);
  useEffect(() => { localStorage.setItem('pbj_hps_prices', JSON.stringify(hpsPrices)); }, [hpsPrices]);
  useEffect(() => { localStorage.setItem('pbj_negotiated_prices', JSON.stringify(negotiatedPrices)); }, [negotiatedPrices]);
  useEffect(() => { localStorage.setItem('pbj_negotiated_before_tax_prices', JSON.stringify(negotiatedBeforeTaxPrices)); }, [negotiatedBeforeTaxPrices]);
  useEffect(() => { localStorage.setItem('pbj_ppn_exempt_items', JSON.stringify(ppnExemptItems)); }, [ppnExemptItems]);
  useEffect(() => {
    if (agreedSnapshot) localStorage.setItem('pbj_agreed_snapshot', JSON.stringify(agreedSnapshot));
    else localStorage.removeItem('pbj_agreed_snapshot');
  }, [agreedSnapshot]);
  useEffect(() => { localStorage.setItem('pbj_hps_value', hpsValue); }, [hpsValue]);
  useEffect(() => { localStorage.setItem('pbj_tech_specs', techSpecs); }, [techSpecs]);
  useEffect(() => { localStorage.setItem('pbj_dpp_specs', JSON.stringify(dppSpecs)); }, [dppSpecs]);
  useEffect(() => { localStorage.setItem('pbj_package_metadata', JSON.stringify(packageMetadata)); }, [packageMetadata]);
  useEffect(() => { localStorage.setItem('pbj_matched_dpa_types', JSON.stringify(matchedDpaTypes)); }, [matchedDpaTypes]);
  useEffect(() => { localStorage.setItem('pbj_dpa_accounts', JSON.stringify(dpaAccounts)); }, [dpaAccounts]);
  useEffect(() => { localStorage.setItem('pbj_dpa_rincian', JSON.stringify(dpaRincian)); }, [dpaRincian]);
  useEffect(() => { localStorage.setItem('pbj_sirup_packages', JSON.stringify(sirupPackages)); }, [sirupPackages]);
  useEffect(() => { localStorage.setItem('pbj_nama_acara', namaAcara); }, [namaAcara]);
  useEffect(() => { localStorage.setItem('pbj_tanggal_surat', tanggalSurat); }, [tanggalSurat]);
  useEffect(() => { if (surveyData) localStorage.setItem('pbj_survey_data', JSON.stringify(surveyData)); }, [surveyData]);
  useEffect(() => { localStorage.setItem('pbj_comparisons', JSON.stringify(comparisons)); }, [comparisons]);
  useEffect(() => { localStorage.setItem('pbj_justifications', JSON.stringify(justifications)); }, [justifications]);
  useEffect(() => { localStorage.setItem('pbj_auto_comparator', autoComparator.toString()); }, [autoComparator]);

  // Auto-populate Program / Kegiatan / Sub-Kegiatan / Sumber Dana dari Master DPA Permendagri jika masih kosong
  const permendagriCacheRef = useRef({});
  useEffect(() => {
    const targetSatker = satkerId || currentUser?.idSatker || '67081';
    const year = activeYear;
    const cacheKey = `${targetSatker}_${year}`;
    const needsFill =
      !packageMetadata?.nomor_program ||
      !packageMetadata?.program ||
      !packageMetadata?.nomor_kegiatan ||
      !packageMetadata?.kegiatan ||
      !packageMetadata?.nomor_sub_kegiatan ||
      !packageMetadata?.sub_kegiatan ||
      !packageMetadata?.sumber_dana;

    if (!needsFill || (!dpaAccounts?.length && !selectedPack)) return;

    let cancelled = false;
    const applyFromTree = (parsedPerm) => {
      if (cancelled || !parsedPerm) return;
      const resolved = resolvePermendagriMeta(parsedPerm, dpaAccounts, selectedPack);
      if (!resolved) return;
      setPackageMetadata(prev => {
        const next = {
          ...prev,
          nomor_program: prev.nomor_program || resolved.nomor_program || '',
          program: prev.program || resolved.program || '',
          nomor_kegiatan: prev.nomor_kegiatan || resolved.nomor_kegiatan || '',
          kegiatan: prev.kegiatan || resolved.kegiatan || '',
          nomor_sub_kegiatan: prev.nomor_sub_kegiatan || resolved.nomor_sub_kegiatan || '',
          sub_kegiatan: prev.sub_kegiatan || resolved.sub_kegiatan || '',
          sumber_dana: prev.sumber_dana || resolved.sumber_dana || selectedPack?.sumberDana || '',
          lokasi_pekerjaan: prev.lokasi_pekerjaan || (currentUser?.department ? `Kantor ${currentUser.department}` : ''),
        };
        const changed = Object.keys(next).some(k => next[k] !== prev[k]);
        return changed ? next : prev;
      });
    };

    if (permendagriCacheRef.current[cacheKey]) {
      applyFromTree(permendagriCacheRef.current[cacheKey]);
      return;
    }

    fetch(`/api/settings/master_dpa_permendagri_${targetSatker}_${year}`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (!data?.value) return;
        const parsed = JSON.parse(data.value);
        permendagriCacheRef.current[cacheKey] = parsed;
        applyFromTree(parsed);
      })
      .catch(() => {});

    return () => { cancelled = true; };
  }, [satkerId, currentUser, dpaAccounts, selectedPack, packageMetadata, setPackageMetadata]);

  
  // Helper to extract Kode Rekening Rincian Objek (5.x.xx.xx.xxx.xxxxx) from SIRUP MAK or DPA account
  const extractRekeningCode = (raw) => {
    const cleaned = String(raw || '').trim().replace(/\.+$/, '');
    if (!cleaned) return '';
    // Strip leading Permendagri 90 Sub-Kegiatan / Kegiatan / Program prefix if present (e.g. 7.01.01.2.09.0006.)
    const withoutSub = cleaned.replace(/^\d+\.\d{2}\.\d{2}\.\d\.\d{2}\.\d{4}\.?/, '');
    const fullMatch = withoutSub.match(/(5\.\d+\.\d{2}\.\d{2}\.\d{2,3}\.\d{3,5})/);
    if (fullMatch) return fullMatch[1];
    const partialMatch = withoutSub.match(/(5\.\d+(?:\.\d+)+)/);
    if (partialMatch) return partialMatch[1];
    return withoutSub;
  };

  // Helper to match DPA Account against SIRUP MAK (strict on Rincian Objek, no 6-digit false positive)
  const areAccountsCompatible = (dpaAcc, sirupMak) => {
    if (!dpaAcc || !sirupMak) return true;
    const cleanDpa = extractRekeningCode(dpaAcc).replace(/[^0-9]/g, '');
    const cleanSirup = extractRekeningCode(sirupMak).replace(/[^0-9]/g, '');
    if (!cleanDpa || !cleanSirup) return true;
    if (cleanDpa === cleanSirup) return true;
    // Allow prefix match only when at least Sub-Objek / Rincian level (>= 10 digits), never 6 digits (510201)
    if (cleanDpa.length >= 10 && cleanSirup.length >= 10) {
      if (cleanSirup.startsWith(cleanDpa) || cleanDpa.startsWith(cleanSirup)) return true;
    }
    return false;
  };

  const getMatchingDpaAccount = (pack) => {
    if (!pack || !dpaAccounts || dpaAccounts.length === 0) return null;
    const stopWords = ['belanja', 'dan', 'untuk', 'kegiatan', 'bahan', 'alat', 'kantor', 'sub', 'penyediaan', 'jasa', 'modal'];

    return dpaAccounts.find(acc => {
      if (pack.mak && acc.account && !areAccountsCompatible(acc.account, pack.mak)) return false;
      const paguDifference = Math.abs((acc.pagu || 0) - (pack.pagu || 0));
      if (paguDifference < 1000) return true;

      const accWords = (acc.name || '').toLowerCase().split(/[\s/.,()-]+/);
      const keywords = accWords.filter(w => w.length > 2 && !stopWords.includes(w));
      const packNameLower = (pack.packName || '').toLowerCase();
        const hasKeywordMatch = keywords.some(kw => packNameLower.includes(kw));
      if (hasKeywordMatch && (pack.pagu || 0) <= (acc.pagu || 0)) return true;

      return false;
    });
  };

  const getPackageItems = (pack) => {
    const cleanCode = (str) => (str || '').toString().replace(/[^0-9]/g, '');

    // 1. If pack is present, check direct match via linkedRekening, mak, or noSirup
    if (pack) {
      const targetKeys = [
        pack.linkedRekening,
        pack.mak,
        pack.noSirup ? `nosirup_${pack.noSirup}` : null
      ].filter(Boolean);

      for (const tKey of targetKeys) {
        if (dpaRincian[tKey] && dpaRincian[tKey].length > 0) {
          return dpaRincian[tKey].map((r, i) => ({
            no: i + 1,
            name: r.nama,
            qty: r.volume,
            unit: r.satuan,
            price: r.harga_satuan,
            dpa_price: r.harga_satuan,
            paguDpa: r.harga_satuan,
            spesifikasi: r.spesifikasi || r.specs || '',
          }));
        }
      }

      // 2. Fuzzy match via clean numeric code (e.g. 51020100100024)
      const targetClean = cleanCode(pack.linkedRekening || pack.mak || pack.noSirup);
      if (targetClean) {
        for (const rKey of Object.keys(dpaRincian)) {
          const rKeyClean = cleanCode(rKey);
          if (rKeyClean && (targetClean.includes(rKeyClean) || rKeyClean.includes(targetClean))) {
            if (dpaRincian[rKey] && dpaRincian[rKey].length > 0) {
              return dpaRincian[rKey].map((r, i) => ({
                no: i + 1,
                name: r.nama,
                qty: r.volume,
                unit: r.satuan,
                price: r.harga_satuan,
                dpa_price: r.harga_satuan,
                paguDpa: r.harga_satuan,
                spesifikasi: r.spesifikasi || r.specs || '',
              }));
            }
          }
        }
      }
    }

    // 3. Absolute Fallback: Merge all available dpaRincian items across all keys
    const allRincianItems = [];
    Object.keys(dpaRincian).forEach(k => {
      if (Array.isArray(dpaRincian[k]) && dpaRincian[k].length > 0) {
        allRincianItems.push(...dpaRincian[k]);
      }
    });

    if (allRincianItems.length > 0) {
      return allRincianItems.map((r, i) => ({
        no: i + 1,
        name: r.nama,
        qty: r.volume,
        unit: r.satuan,
        price: r.harga_satuan,
        dpa_price: r.harga_satuan,
        paguDpa: r.harga_satuan,
        spesifikasi: r.spesifikasi || r.specs || '',
      }));
    }

    // 4. Default fallback if no DPA items uploaded yet
    return [
      {
        no: 1,
        name: pack?.packName || pack?.namaPaket || 'Paket Pengadaan',
        qty: 1,
        unit: 'Paket',
        price: pack?.pagu || 0,
        dpa_price: pack?.pagu || 0,
        paguDpa: pack?.pagu || 0,
        spesifikasi: pack?.spesifikasi || '',
      }
    ];
  };

  const silentReset = useCallback(() => {
    localStorage.removeItem('pbj_dpa_name');
    localStorage.removeItem('pbj_scraped_data');
    localStorage.removeItem('pbj_matched_dpa_types');
    localStorage.removeItem('pbj_selected_pack');
    localStorage.removeItem('pbj_step');
    localStorage.removeItem('pbj_hps_value');
    localStorage.removeItem('pbj_hps_prices');
    localStorage.removeItem('pbj_tech_specs');
    localStorage.removeItem('pbj_dpa_accounts');
    localStorage.removeItem('pbj_dpa_rincian');
    localStorage.removeItem('pbj_sirup_packages');
    localStorage.removeItem('pbj_hps_exempt_selected');
    localStorage.removeItem('pbj_survey_data');
    localStorage.removeItem('pbj_package_metadata');
    localStorage.removeItem('pbj_nama_acara');
    localStorage.removeItem('pbj_tanggal_surat');
    localStorage.removeItem('pbj_current_project_id');
    localStorage.removeItem('pbj_status');
    localStorage.removeItem('pbj_comparisons');
    localStorage.removeItem('pbj_justifications');
    localStorage.removeItem('pbj_auto_comparator');
    localStorage.removeItem('pbj_ppn_exempt_items');
    localStorage.removeItem('pbj_agreed_snapshot');
    
    setDpaName(null);
    setComparisons({});
    setJustifications({});
    setAutoComparator(false);
    setPpnExemptItems({});
    setAgreedSnapshot(null);
    setScrapedData([]);
    setMatchedDpaTypes([]);
    setSelectedPack(null);
    setStep(1);
    setHpsValue('');
    setHpsPrices({});
    setTechSpecs('');
    setDpaAccounts([]);
    setDpaRincian({});
    setSirupPackages([]);
    setIsHpsExemptSelected(false);
    setSurveyData(null);
    setPackageMetadata({ 
      lokasi_pekerjaan: '', 
      waktu_penyelesaian: '14 (empat belas) hari kalender', 
      program: '', 
      kegiatan: '', 
      sub_kegiatan: '', 
      nomor_dpp: '',
      tanggal_dpp: '',
      nomor_nd: '',
      tanggal_nd: '',
      nomor_bahp: '',
      tanggal_bahp: '',
      id_rup: ''
    });
    setNamaAcara('');
    setCurrentProjectId(null);
    setStatus('Draft');
  }, []);

  const resetAll = () => {
    if (!confirm('Anda yakin ingin mereset semua data? Proses ini tidak dapat dibatalkan.')) return;
    silentReset();
  };

  const loadProjectData = async (projectInput) => {
    try {
      if (!projectInput) return;
      let project = projectInput;
      if (typeof projectInput === 'string' || typeof projectInput === 'number') {
        const res = await fetch(`/api/projects/${projectInput}`);
        if (res.ok) {
          project = await res.json();
        } else {
          console.error('Failed to fetch project by ID:', projectInput);
          return;
        }
      }

      const parsed = typeof project.description === 'string' ? JSON.parse(project.description || '{}') : (project.description || {});
      setCurrentProjectId(project.id.toString());
      setStatus(project.status || 'Draft');
      
      // If it is submitted, parsed has no selectedPack directly but has the flat properties
      if (parsed.selectedPack) {
        const pack = { ...parsed.selectedPack };
        if (pack.noSirup && pack.noSirup.includes('.')) {
          pack.mak = pack.mak || pack.noSirup;
          pack.noSirup = '';
        }
        setSelectedPack(pack);
      } else if (parsed.packName || parsed.pagu) {
        const safeSirup = (parsed.noSirup && !parsed.noSirup.includes('.')) ? parsed.noSirup : '';
        setSelectedPack({
          packName: parsed.packName,
          pagu: parsed.pagu,
          mak: parsed.mak || '',
          volume: parsed.volume || '1 Paket',
          spesifikasi: parsed.spesifikasi || '',
          noSirup: safeSirup,
          klpd: parsed.klpd || '',
          satker: parsed.satker || '',
          uraian: parsed.uraian || parsed.packName || '',
        });
      }

      if (parsed.namaAcara) setNamaAcara(parsed.namaAcara);
      if (parsed.dpaAccounts && parsed.dpaAccounts.length > 0) {
        setDpaAccounts(parsed.dpaAccounts);
      }

      if (parsed.dpaRincian && Object.keys(parsed.dpaRincian).length > 0) {
        setDpaRincian(parsed.dpaRincian);
      } else {
        // 💡 AUTOMATIC SATKER DPA GROUND TRUTH FALLBACK FROM POSTGRESQL DB:
        // Jika project ini belum memiliki dpaRincian tersimpan di JSON-nya, langsung ambil DPA Ground Truth milik Satker dari DB Sentral!
        const targetSatker = parsed.idSatker || project.id_satker || satkerId || '67081';
        const targetTahun = project.tahun_anggaran || activeYear;
        fetch(`/api/dpa/accounts/get?satker_id=${targetSatker}&tahun=${targetTahun}`)
          .then(res => res.ok ? res.json() : null)
          .then(data => {
            if (data && data.success && data.accounts?.length > 0) {
              const mappedAcc = data.accounts.map(acc => ({
                account: acc.kode_rekening,
                name: acc.uraian_rekening,
                pagu: acc.pagu_dpa,
                confidence: acc.confidence,
                ocr_engine: acc.ocr_engine,
                pagu_method: acc.pagu_method,
                verified: acc.is_verified,
                is_valid: acc.is_valid,
                validation_reason: acc.validation_reason,
                _from_db: true,
              }));
              setDpaAccounts(prev => (prev && prev.length > 0) ? prev : mappedAcc);

              const dbRincian = {};
              data.accounts.forEach(acc => {
                if (acc.items?.length > 0) {
                  dbRincian[acc.kode_rekening] = acc.items.map(it => ({
                    no: it.no_urut,
                    nama: it.nama_barang,
                    volume: it.volume,
                    satuan: it.satuan,
                    harga_satuan: it.harga_satuan,
                    harga_total: it.harga_total,
                    spesifikasi: it.spesifikasi || ''
                  }));
                }
              });
              if (Object.keys(dbRincian).length > 0) {
                setDpaRincian(prev => (prev && Object.keys(prev).length > 0) ? prev : dbRincian);
              }
            }
          })
          .catch(err => console.error("Error fetching Satker DPA Ground Truth fallback:", err));
      }

      // CRITICAL FIX: We only merge `parsed.docSettings` if the project is LOCKED.
      // For Drafts, we want the "Template Surat" menu (which saves to localStorage) to act as a GLOBAL source of truth.
      // But for Locked documents, we MUST show the exact snapshot (including signatures and Kop Surat at the time).
      
      if (project.status && project.status !== 'Draft') {
        setStep(5);
        if (parsed.docSettings) {
          setDocSettings(parsed.docSettings);
        }
      } else if (parsed.step) {
        setStep(parsed.step);
      } else {
        // Fallback for old projects without parsed.step
        if (parsed.items || (parsed.dpaRincian && Object.keys(parsed.dpaRincian).length > 0)) {
          setStep(4); // Or 3 if no template data, but 4 is safe to reveal
        } else if (parsed.selectedPack) {
          setStep(3);
        } else {
          setStep(2);
        }
      }
      
      if (parsed.surveyData) {
        setSurveyData(parsed.surveyData);
      } else if (parsed.items) {
        setSurveyData({
          products: parsed.items.map(item => ({
            name: item.name,
            price: item.price,
            vendor: item.vendor || '',
            link: item.link || '',
            img: item.img || ''
          }))
        });
      }

      if (parsed.hpsValue) setHpsValue(parsed.hpsValue);
      if (parsed.isHpsExemptSelected !== undefined) setIsHpsExemptSelected(parsed.isHpsExemptSelected);
      if (parsed.dppSpecs) {
        setDppSpecs(prev => {
          const loadedWaktu = parsed.dppSpecs.waktu;
          const isGeneric = !loadedWaktu || 
            loadedWaktu === '1 (Satu) hari kerja' || 
            loadedWaktu === '14 (Empat Belas) hari kalender' ||
            loadedWaktu === '14 (empat belas) hari kalender';
          
          const defaultForPack = getDefaultWaktuForPackage(parsed.selectedPack || parsed, parsed.selectedTplId, parsed.dppSpecs);
          const effectiveWaktu = isGeneric ? defaultForPack : loadedWaktu;

          return {
            ...prev,
            ...parsed.dppSpecs,
            waktu: effectiveWaktu,
            jenisPemeliharaan: parsed.dppSpecs.jenisPemeliharaan || 'lainnya',
            maintenanceObjects: parsed.dppSpecs.maintenanceObjects || [],
            maintenanceParams: parsed.dppSpecs.maintenanceParams || {},
            maintenanceHpsItems: parsed.dppSpecs.maintenanceHpsItems || []
          };
        });
      }
      
      if (parsed.packageMetadata) {
        let md = parsed.packageMetadata;
        
        // Auto-fix/migrate old combined strings
        let nomor_program = md.nomor_program || '';
        let program = md.program || parsed.program || '';
        if (!nomor_program && program.includes(' - ')) {
           const p = program.split(' - ');
           nomor_program = p[0].trim();
           program = p.slice(1).join(' - ').trim();
        }

        let nomor_kegiatan = md.nomor_kegiatan || '';
        let kegiatan = md.kegiatan || parsed.kegiatan || '';
        if (!nomor_kegiatan && kegiatan.includes(' - ')) {
           const k = kegiatan.split(' - ');
           nomor_kegiatan = k[0].trim();
           kegiatan = k.slice(1).join(' - ').trim();
        }

        let nomor_sub_kegiatan = md.nomor_sub_kegiatan || '';
        let sub_kegiatan = md.sub_kegiatan || parsed.sub_kegiatan || '';
        let sumber_dana = md.sumber_dana || '';
        
        if (!sumber_dana && sub_kegiatan.toLowerCase().includes('sumber pendanaan')) {
           const sdParts = sub_kegiatan.split(/Sumber Pendanaan\s*:?\s*/i);
           if (sdParts.length > 1) {
               sumber_dana = sdParts[1].trim();
               sub_kegiatan = sdParts[0].trim();
           }
        }

        if (!nomor_sub_kegiatan && sub_kegiatan.includes(' - ')) {
           const numMatch = sub_kegiatan.match(/^([\d\.]+)\s*-\s*(.*)/);
           if (numMatch) {
               nomor_sub_kegiatan = numMatch[1].trim();
               sub_kegiatan = numMatch[2].trim();
           }
        }

        const rawIdRup = md.id_rup || (parsed.selectedPack?.noSirup && !parsed.selectedPack.noSirup.includes('.') ? parsed.selectedPack.noSirup : '');
        const cleanIdRup = (rawIdRup && !String(rawIdRup).includes('.')) ? String(rawIdRup).trim() : '';

        setPackageMetadata({
          ...md,
          lokasi_pekerjaan: md.lokasi_pekerjaan || parsed.location || '',
          waktu_penyelesaian: md.waktu_penyelesaian || parsed.duration || '14 (empat belas) hari kalender',
          program: program,
          kegiatan: kegiatan,
          sub_kegiatan: sub_kegiatan,
          nomor_program: nomor_program,
          nomor_kegiatan: nomor_kegiatan,
          nomor_sub_kegiatan: nomor_sub_kegiatan,
          sumber_dana: sumber_dana,
          nomor_dpp: md.nomor_dpp || parsed.nomor_dpp || '',
          tanggal_dpp: md.tanggal_dpp || parsed.tanggal_dpp || '',
          nomor_nd: md.nomor_nd || parsed.nomor_nd || '',
          tanggal_nd: md.tanggal_nd || parsed.tanggal_nd || '',
          nomor_bahp: md.nomor_bahp || parsed.nomor_bahp || '',
          tanggal_bahp: md.tanggal_bahp || parsed.tanggal_bahp || '',
          id_rup: cleanIdRup
        });
      } else {
        const rawIdRup = parsed.selectedPack?.noSirup && !parsed.selectedPack.noSirup.includes('.') ? parsed.selectedPack.noSirup : '';
        const cleanIdRup = (rawIdRup && !String(rawIdRup).includes('.')) ? String(rawIdRup).trim() : '';

        setPackageMetadata({
          lokasi_pekerjaan: parsed.location || '',
          waktu_penyelesaian: parsed.duration || '14 (empat belas) hari kalender',
          program: parsed.program || '',
          kegiatan: parsed.kegiatan || '',
          sub_kegiatan: parsed.sub_kegiatan || '',
          nomor_sub_kegiatan: '',
          sumber_dana: '',
          nomor_dpp: parsed.nomor_dpp || '',
          tanggal_dpp: parsed.tanggal_dpp || '',
          nomor_nd: parsed.nomor_nd || '',
          tanggal_nd: parsed.tanggal_nd || '',
          nomor_bahp: parsed.nomor_bahp || '',
          tanggal_bahp: parsed.tanggal_bahp || '',
          id_rup: cleanIdRup
        });
      }

      if (parsed.techSpecs) setTechSpecs(parsed.techSpecs);
      
      if (parsed.hpsPrices) {
        setHpsPrices(parsed.hpsPrices);
      } else if (parsed.items) {
        const prices = {};
        parsed.items.forEach(item => {
          prices[item.name] = item.price;
        });
        setHpsPrices(prices);
      }

      if (parsed.negotiatedPrices) {
        setNegotiatedPrices(parsed.negotiatedPrices);
      }
      if (parsed.negotiatedBeforeTaxPrices) {
        setNegotiatedBeforeTaxPrices(parsed.negotiatedBeforeTaxPrices);
      }
      if (parsed.ppnExemptItems) {
        setPpnExemptItems(parsed.ppnExemptItems);
      }
      setAgreedSnapshot(parsed.agreedSnapshot || null);

      if (parsed.tanggalSurat) setTanggalSurat(parsed.tanggalSurat);
      if (parsed.comparisons) setComparisons(parsed.comparisons);
      if (parsed.justifications) setJustifications(parsed.justifications);
      if (parsed.autoComparator !== undefined) setAutoComparator(parsed.autoComparator);
      if (parsed.selectedNdTplId) setSelectedNdTplId(parsed.selectedNdTplId);
      else setSelectedNdTplId('');
      if (parsed.selectedTplId) setSelectedTplId(parsed.selectedTplId);
      else if (parsed.selectedPack?.dppTemplateId) setSelectedTplId(parsed.selectedPack.dppTemplateId);
      else if (parsed.dppSpecs?.templateId) setSelectedTplId(parsed.dppSpecs.templateId);
      else setSelectedTplId(''); // Reset agar defaultTplId dari nama paket yang berlaku

      // 💡 RE-HYDRATION RESTORATION: Jika browser history / localStorage terhapus, pulihkan kembali dari DB Sentral PostgreSQL
      try {
        if (parsed.dpaRincian) localStorage.setItem('pbj_dpa_rincian', JSON.stringify(parsed.dpaRincian));
        if (parsed.surveyData) localStorage.setItem('pbj_survey_data', JSON.stringify(parsed.surveyData));
        if (parsed.hpsPrices) localStorage.setItem('pbj_hps_prices', JSON.stringify(parsed.hpsPrices));
        if (parsed.negotiatedPrices) localStorage.setItem('pbj_negotiated_prices', JSON.stringify(parsed.negotiatedPrices));
        if (parsed.negotiatedBeforeTaxPrices) localStorage.setItem('pbj_negotiated_before_tax_prices', JSON.stringify(parsed.negotiatedBeforeTaxPrices));
        if (parsed.ppnExemptItems) localStorage.setItem('pbj_ppn_exempt_items', JSON.stringify(parsed.ppnExemptItems));
        if (parsed.agreedSnapshot) localStorage.setItem('pbj_agreed_snapshot', JSON.stringify(parsed.agreedSnapshot));
        else localStorage.removeItem('pbj_agreed_snapshot');
        if (parsed.packageMetadata) localStorage.setItem('pbj_package_metadata', JSON.stringify(parsed.packageMetadata));
        if (parsed.dppSpecs) localStorage.setItem('pbj_dpp_specs', JSON.stringify(parsed.dppSpecs));
        if (parsed.comparisons) localStorage.setItem('pbj_comparisons', JSON.stringify(parsed.comparisons));
        if (parsed.justifications) localStorage.setItem('pbj_justifications', JSON.stringify(parsed.justifications));
        if (parsed.dpaAccounts) localStorage.setItem('pbj_dpa_accounts', JSON.stringify(parsed.dpaAccounts));
        if (id) localStorage.setItem('pbj_current_project_id', id.toString());
      } catch (hydrationErr) {
        console.warn('Re-hydration storage warning:', hydrationErr);
      }
    } catch(e) {
      console.error('Failed to load project data:', e);
    }
  };

  const handleSimpanPaket = async (silent = false) => {
    // Prevent overlapping saves (including manual click while background save runs)
    if (isSavingRef.current) {
      return;
    }
    
    try {
      isSavingRef.current = true;
      setAutoSaveStatus('saving');
      if (!silent) setIsUpdating(true);
      let totalPagu = 0;
      if (selectedPack && selectedPack.pagu) {
        totalPagu = parseFloat(selectedPack.pagu) || 0;
      } else {
        Object.values(dpaRincian).forEach(r => { 
          totalPagu += parseFloat(r.pagu) || parseFloat(r.harga_total) || 0; 
        });
      }

      const namaPaket = selectedPack
        ? (selectedPack.namaPaket || selectedPack.packName || `Pengadaan ${Object.keys(dpaRincian).join(', ')}`)
        : `Pengadaan ${Object.keys(dpaRincian).join(', ')}`;

      // Gunakan Nama Acara sebagai identitas utama DPP, fallback ke nama SIRUP
      const namaUtamaDpp = namaAcara?.trim() || namaPaket || 'Paket Pengadaan';

      const activeProjectId = currentProjectIdRef.current;

      const basePayload = {
        name: namaUtamaDpp,
        budget: totalPagu,
        status: status || 'Draft',
        tahun_anggaran: Number(packageMetadata?.tahun_anggaran) || activeYear,
        ppk_name: docSettings?.namaPpk || currentUser?.name || '',
        ppk_nip: docSettings?.nipPpk || currentUser?.nip || '',
        pp_name: docSettings?.namaPp || '',
        pp_nip: docSettings?.nipPp || '',
        description: JSON.stringify({
          selectedPack,
          namaAcara: namaAcara?.trim() || '',
          dpaAccounts,
          dpaRincian,
          docSettings,
          step,
          status: status || 'Draft',
          surveyData,
          hpsValue,
          isHpsExemptSelected,
          packageMetadata,
          dppSpecs,
          techSpecs,
          hpsPrices,
          negotiatedPrices,
          negotiatedBeforeTaxPrices,
          ppnExemptItems,
          agreedSnapshot: agreedSnapshotRef.current,
          tanggalSurat,
          selectedTplId,
          selectedNdTplId,
          comparisons,
          justifications,
          autoComparator,
          items: getPackageItems(selectedPack)
        })
      };

      const submissionPayload = activeProjectId
        ? basePayload
        : { ...basePayload, idSatker: satkerId };
      
      let res = await fetch(activeProjectId ? `/api/projects/${activeProjectId}` : '/api/projects', {
        method: activeProjectId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(submissionPayload)
      });
      
      // Auto-fallback: Jika PUT gagal karena project tidak ditemukan (404), buat baru (POST)
      if (activeProjectId && res.status === 404) {
        console.warn('Proyek lama tidak ditemukan (404), membuat proyek baru sebagai fallback...');
        setCurrentProjectId(null);
        localStorage.removeItem('pbj_current_project_id');
        res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...basePayload, idSatker: satkerId })
        });
      }

      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `HTTP ${res.status}`);
      }
      
      const savedData = await res.json();
      if (!activeProjectId && savedData.id) {
        const newId = savedData.id.toString();
        setCurrentProjectId(newId);
        currentProjectIdRef.current = newId;
        localStorage.setItem('pbj_current_project_id', newId);
      }

      setHasUnsavedChanges(false);
      setAutoSaveStatus('saved');
      setLastSavedAt(new Date());
      
      if (!silent) {
        alert(activeProjectId ? '✅ Draft DPP berhasil diperbarui di Database Sentral!' : '✅ Draft DPP berhasil disimpan ke Database Sentral!');
      }
    } catch (e) {
      console.error('Simpan paket error:', e);
      setAutoSaveStatus('error');
      if (!silent) {
        alert('Gagal menyimpan ke database: ' + e.message + '\n\n(Data tetap tersimpan di localStorage browser Anda)');
      }
    } finally {
      if (!silent) setIsUpdating(false);
      isSavingRef.current = false;
    }
  };

  // Auto-save Draft secara otomatis saat user masuk Step >= 2 atau mengubah data DPA/HPS (tidak memengaruhi realisasi)
  useEffect(() => {
    if (!selectedPack || step < 2) return;
    if (status && status !== 'Draft') return;

    const timer = setTimeout(() => {
      handleSimpanPaket(true);
    }, 1000);

    return () => clearTimeout(timer);
  }, [step, selectedPack, namaAcara, dpaAccounts, dpaRincian, hpsValue, hpsPrices, packageMetadata, status]);

  // Peringatan browser jika ada perubahan yang belum tersimpan ke database sentral
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (hasUnsavedChanges && step > 1) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges, step]);

  // Auto-save silently hanya untuk paket yang SUDAH pernah disimpan (punya currentProjectId).
  // Untuk paket baru yang belum pernah diklik "Simpan Paket", tandai hasUnsavedChanges = true agar user diperingatkan.
  useEffect(() => {
    if (step > 1 && (selectedPack || Object.keys(dpaRincian).length > 0)) {
      if (currentProjectIdRef.current && status === 'Draft') {
        setHasUnsavedChanges(true);
        const timer = setTimeout(() => {
          handleSimpanPaket(true);
        }, 1500);
        return () => clearTimeout(timer);
      } else if (!currentProjectIdRef.current) {
        setHasUnsavedChanges(true);
      }
    }
  }, [step, surveyData, dpaRincian, hpsPrices, negotiatedPrices, negotiatedBeforeTaxPrices, dppSpecs, isHpsExemptSelected, comparisons, justifications, autoComparator, status, selectedTplId, packageMetadata, namaAcara, tanggalSurat, selectedNdTplId, techSpecs, ppnExemptItems, agreedSnapshot]);

  const value = {
    comparisons, setComparisons,
    justifications, setJustifications,
    autoComparator, setAutoComparator,
    docSettings, setDocSettings,
    step, setStep,
    dpaName, setDpaName,
    satkerId, setSatkerId,
    availableSatkers,
    scrapedData, setScrapedData,
    selectedPack, setSelectedPack,
    detailModalPack, setDetailModalPack,
    rincianModal, setRincianModal,
    hpsValue, setHpsValue,
    isHpsExemptSelected, setIsHpsExemptSelected,
    hpsPrices, setHpsPrices,
    negotiatedPrices, setNegotiatedPrices,
    negotiatedBeforeTaxPrices, setNegotiatedBeforeTaxPrices,
    ppnExemptItems, setPpnExemptItems,
    agreedSnapshot, setAgreedSnapshot,
    techSpecs, setTechSpecs,
    dppSpecs, setDppSpecs,
    packageMetadata, setPackageMetadata,
    selectedTplId, setSelectedTplId,
    selectedNdTplId, setSelectedNdTplId,
    matchedDpaTypes, setMatchedDpaTypes,
    dpaAccounts, setDpaAccounts,
    dpaRincian, setDpaRincian,
    sirupPackages, setSirupPackages,
    namaAcara, setNamaAcara,
    isUpdating, setIsUpdating,
    surveyLoading, setSurveyLoading,
    surveyData, setSurveyData,
    surveyLogs, setSurveyLogs,
    aiError, setAiError,
    activeDocPreview, setActiveDocPreview,
    resetAll, silentReset, handleSimpanPaket, loadProjectData, currentUser,
    tanggalSurat, setTanggalSurat,
    currentProjectId, status, setStatus,
    hasUnsavedChanges, autoSaveStatus, lastSavedAt
  , getPackageItems, areAccountsCompatible};

  return <PPKContext.Provider value={value}>{children}</PPKContext.Provider>;
}
