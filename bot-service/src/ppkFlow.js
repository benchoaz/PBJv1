const { InlineKeyboard } = require('grammy');
const apiClient = require('./apiClient');

function formatRp(num) {
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

/**
 * Split combined SIRUP MAK (e.g. 7.01.01.2.09.0006.5.1.02.03.002.00405.) into subCode and rekeningCode.
 */
function extractMakParts(rawMak) {
  const cleaned = String(rawMak || '').trim().replace(/\.+$/, '');
  const subMatch = cleaned.match(/(\d+\.\d{2}\.\d{2}\.\d\.\d{2}\.\d{4})/);
  const withoutSub = cleaned.replace(/^\d+\.\d{2}\.\d{2}\.\d\.\d{2}\.\d{4}\.?/, '');
  const rekMatch = withoutSub.match(/(5\.\d+\.\d{2}\.\d{2}\.\d{2,3}\.\d{3,5})/) || withoutSub.match(/(5\.\d+(?:\.\d+)+)/);
  return {
    subCode: subMatch ? subMatch[1] : '',
    rekeningCode: rekMatch ? rekMatch[1] : '',
  };
}

/**
 * Classify SIRUP procurement method and return tailored advice for non-E-Purchasing packages.
 */
function classifyProcurementMethod(pack) {
  const rawMethod = String(pack?.metode_pemilihan || pack?.metode_pengadaan || pack?.metode || '').trim();
  const lower = rawMethod.toLowerCase();
  const pagu = Number(pack?.pagu_sirup || pack?.pagu || pack?.total_pagu || 0);

  if (!rawMethod || /e-?purchasing|katalog/i.test(lower)) {
    return { isEPurchasing: true, methodLabel: rawMethod || 'E-Purchasing', advice: '' };
  }
  if (/swakelola/i.test(lower)) {
    return {
      isEPurchasing: false,
      methodLabel: rawMethod,
      advice:
        '💡 *Saran Bot:* Paket ini menggunakan metode *Swakelola* (tidak melalui e-Katalog/penyedia).\n' +
        'Silakan siapkan RAB & SK Tim Swakelola, lalu catat realisasinya melalui aplikasi Web: https://propbj.web.id/ppk/persiapan',
    };
  }
  if (/pengadaan\s*langsung/i.test(lower)) {
    const note = pagu > 0 && pagu <= 10000000
      ? 'Nilai paket ≤ Rp 10 Juta dapat menggunakan *Bukti Pembelian/Nota/Kuitansi*.'
      : 'Paket Pengadaan Langsung (> Rp 10 Juta) memerlukan *Penetapan HPS* dan penerbitan *SPK*.';
    return {
      isEPurchasing: false,
      methodLabel: rawMethod,
      advice:
        `💡 *Saran Bot:* Paket ini menggunakan metode *${rawMethod}*.\n${note}\n` +
        'Saat ini bot difokuskan untuk *E-Purchasing*. Silakan proses paket ini melalui Web: https://propbj.web.id/ppk/persiapan',
    };
  }
  return {
    isEPurchasing: false,
    methodLabel: rawMethod,
    advice:
      `💡 *Saran Bot:* Paket ini menggunakan metode *${rawMethod}*.\n` +
      'Saat ini bot difokuskan untuk *E-Purchasing*. Silakan lanjutkan persiapan dokumennya melalui Web: https://propbj.web.id/ppk/persiapan',
  };
}

/**
 * Step PPK-1: Inspect selected SIRUP package against DPA & RAK, then prompt delivery location & timeline.
 */
async function handlePickSirup(ctx, sess, kodeRup) {
  const user = sess.user;
  const activeSatkerId = sess.activeSatkerId || String(user?.idSatker || '').split(',')[0].trim();
  const year = new Date().getFullYear();

  const [sirupRes, dpaRes, rakRes] = await Promise.all([
    apiClient.getSavedSirup(activeSatkerId, year).catch(() => ({})),
    apiClient.getDpaAccounts(activeSatkerId, year).catch(() => ({})),
    apiClient.getRakAccounts(activeSatkerId, year).catch(() => ({})),
  ]);

  const sirupList = Array.isArray(sirupRes?.packages) ? sirupRes.packages : (Array.isArray(sirupRes) ? sirupRes : []);
  const pack = sirupList.find(p => {
    if (String(kodeRup).startsWith('ID_')) {
      return String(p.id) === String(kodeRup).slice(3);
    }
    return String(p.no_sirup || p.kode_rup || p.kodeRup) === String(kodeRup);
  });
  if (!pack) {
    await ctx.reply(`⚠️ Paket SIRUP (${kodeRup}) tidak ditemukan. Ketik /paket untuk memilih ulang.`);
    return;
  }

  const makParts = extractMakParts(pack.mak);
  const dpaList = Array.isArray(dpaRes?.accounts) ? dpaRes.accounts : [];
  const cleanDigits = s => String(s || '').replace(/[^0-9]/g, '');
  const sirupPagu = Number(pack.pagu_sirup || pack.pagu || pack.total_pagu || 0);
  const subPhraseMatch = String(pack.nama_paket || pack.packName || '').match(/(?:pada\s+sub\s*(?:giat|kegiatan)|sub\s*(?:giat|kegiatan))\s+(.+?)(?:\(|$)/i);
  const subTokens = (subPhraseMatch ? subPhraseMatch[1] : '')
    .toLowerCase()
    .split(/[\s/.,()-]+/)
    .filter(w => w.length > 3);

  let matchedDpa = null;
  let bestDpaScore = 0;
  for (const a of dpaList) {
    let sc = 0;
    const aDigits = cleanDigits(a.kode_rekening);
    const sDigits = cleanDigits(makParts.rekeningCode);
    const aSub = String(a.sub_kegiatan || '').toLowerCase();
    if (sDigits && aDigits === sDigits) sc += 150;
    if (makParts.subCode && aSub.includes(makParts.subCode.toLowerCase())) sc += 200;
    if (sirupPagu > 0 && Math.abs(Number(a.pagu_dpa || 0) - sirupPagu) < 1000) sc += 120;
    if (subTokens.length > 0 && aSub) {
      const hits = subTokens.filter(t => aSub.includes(t)).length;
      if (hits >= Math.max(2, Math.ceil(subTokens.length * 0.5))) sc += 120;
    }
    if (sc > bestDpaScore) {
      bestDpaScore = sc;
      matchedDpa = a;
    }
  }
  if (bestDpaScore < 120) matchedDpa = null;

  const rakList = Array.isArray(rakRes?.accounts) ? rakRes.accounts : [];
  const matchedRak = matchedDpa
    ? rakList.find(r => cleanDigits(r.kode_rekening) === cleanDigits(matchedDpa.kode_rekening))
    : null;

  const items = matchedDpa?.items || [];
  sess.draft = {
    kodeRup,
    pack,
    makParts,
    matchedDpa,
    matchedRak,
    items,
    location: user.department || 'Kab. Probolinggo',
    timeline: '2 Hari Kalender',
    surveyResults: [],
  };

  let msg = `📌 *Paket SIRUP Dipilih*\n`;
  msg += `• Nama: *${pack.nama_paket || pack.packName}*\n`;
  msg += `• RUP: \`${kodeRup}\`\n`;
  msg += `• Pagu SIRUP: *${formatRp(pack.pagu_sirup || pack.pagu || pack.total_pagu)}*\n`;
  if (makParts.subCode || makParts.rekeningCode) {
    msg += `• MAK: Sub \`${makParts.subCode || '-'}\` | Rek \`${makParts.rekeningCode || '-'}\`\n`;
  }
  msg += matchedDpa
    ? `• DPA Cocok: ✅ ${matchedDpa.uraian_rekening} (${items.length} item)\n`
    : `• DPA Cocok: ⚠️ Belum ditemukan di Bank DPA Satker\n`;

  if (matchedRak) {
    const totalRak = ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'ags', 'sep', 'okt', 'nov', 'des']
      .reduce((sum, m) => sum + Number(matchedRak[m] || 0), 0);
    msg += `• Total RAK Terjadwal: ${formatRp(totalRak)}\n`;
  }

  const methodCheck = classifyProcurementMethod(pack);
  msg += `• Metode: *${methodCheck.methodLabel}*\n`;

  if (!methodCheck.isEPurchasing) {
    msg += `\n${methodCheck.advice}`;
    await ctx.reply(msg, { parse_mode: 'Markdown' });
    return;
  }

  msg += `\nPilih *Lokasi Pengiriman* & *Waktu Pelaksanaan*, lalu jalankan survei:`;

  const kb = new InlineKeyboard()
    .text(`📍 Kantor (${user.department || 'Satker'})`, 'ppk_loc:kantor')
    .text('⏱️ 2 Hari Kalender', 'ppk_time:2 Hari Kalender')
    .row()
    .text('⏱️ 1 Hari (Hari H)', 'ppk_time:1 Hari (Hari H)')
    .text('⏱️ 30 Hari Kerja', 'ppk_time:30 Hari Kerja')
    .row()
    .text('🔍 Mulai Survei e-Katalog', 'ppk_run_survey');

  await ctx.reply(msg, { parse_mode: 'Markdown', reply_markup: kb });
}

/**
 * Step PPK-2: Trigger asynchronous e-Katalog survey + DSS distance evaluation.
 */
async function handleRunSurvey(ctx, sess) {
  const draft = sess.draft;
  if (!draft || !draft.pack) {
    await ctx.reply('⚠️ Pilih paket SIRUP terlebih dahulu melalui /paket.');
    return;
  }

  await ctx.reply('⏳ Sedang menjalankan survei e-Katalog & evaluasi jarak (DSS)... Mohon tunggu sebentar.');

  const surveyItems = (draft.items && draft.items.length > 0)
    ? draft.items.map((it, idx) => ({
        no: idx + 1,
        name: it.nama_barang || it.nama || draft.pack.nama_paket,
        qty: Number(it.volume || 1),
        maxPrice: Number(it.harga_satuan || draft.pack.pagu_sirup || draft.pack.pagu || 0),
        locations: [draft.location || 'Kab. Probolinggo'],
        targetVendor: draft.targetVendor || '',
        autoComparator: true,
        maxProviders: 3,
      }))
    : [{
        no: 1,
        name: draft.pack.nama_paket || draft.pack.packName,
        qty: 1,
        maxPrice: Number(draft.pack.pagu_sirup || draft.pack.pagu || draft.pack.total_pagu || 0),
        locations: [draft.location || 'Kab. Probolinggo'],
        targetVendor: draft.targetVendor || '',
        autoComparator: true,
        maxProviders: 3,
      }];

  try {
    const runRes = await apiClient.runSurvey({ items: surveyItems });
    const jobId = runRes?.jobId;
    if (!jobId) {
      await ctx.reply('⚠️ Survey service tidak mengembalikan jobId.');
      return;
    }

    let finalData = null;
    for (let i = 0; i < 24; i++) {
      await new Promise(r => setTimeout(r, 3000));
      const st = await apiClient.getSurveyStatus(jobId);
      if (st?.status === 'completed' || st?.done) {
        finalData = st.results || st.data || [];
        break;
      }
      if (st?.status === 'failed') {
        await ctx.reply('❌ Survei gagal: ' + (st.error || 'Unknown error'));
        return;
      }
    }

    if (!finalData || finalData.length === 0) {
      await ctx.reply('⚠️ Survei selesai atau timeout tanpa kandidat. Coba /paket ulang atau cek di Web.');
      return;
    }

    draft.surveyResults = finalData;
    const first = finalData[0];

    // Evaluate distance via DSS if available
    let dssNote = '';
    try {
      const dss = await apiClient.evaluateDistance({
        target_location: draft.location || 'Kab. Probolinggo',
        item_name: first.name || '',
        vendors: [{
          vendor_name: first.vendor || '',
          subdistrict: first.location || '',
        }],
      });
      const r0 = dss?.results?.[0];
      if (r0) dssNote = `\n• DSS Jarak: *${r0.title}* (${r0.summary || ''})`;
    } catch {}

    const msg =
      `✅ *Hasil Survei e-Katalog*\n` +
      `• Item: *${first.name || '-'}*\n` +
      `• Penyedia Utama: *${first.vendor || '-'}* (${first.location || '-'})\n` +
      `• Harga Tayang: *${formatRp(first.price)}*` +
      dssNote +
      `\n\nKirim paket ini ke Pejabat Pengadaan (PP)?`;

    const kb = new InlineKeyboard()
      .text('✅ Setujui & Kirim ke PP', 'ppk_send_pp')
      .text('🔄 Cari Ulang', 'ppk_run_survey');

    await ctx.reply(msg, { parse_mode: 'Markdown', reply_markup: kb });
  } catch (err) {
    await ctx.reply('❌ Gagal menjalankan survei: ' + (err.response?.data?.error || err.message));
  }
}

module.exports = { extractMakParts, classifyProcurementMethod, handlePickSirup, handleRunSurvey };
