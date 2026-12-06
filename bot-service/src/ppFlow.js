const { InlineKeyboard, InputFile } = require('grammy');
const JSZip = require('jszip');
const apiClient = require('./apiClient');

function formatRp(num) {
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildDocumentHtml(docTitle, proj, user, nomorSurat = '') {
  const today = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
  const name = escapeHtml(proj.name || proj.title || 'Paket Pengadaan');
  const satker = escapeHtml(user?.department || proj.department || 'Satuan Kerja');
  const ppkName = escapeHtml(user?.name || 'Pejabat Pembuat Komitmen');
  const total = formatRp(proj.total_budget || proj.pagu || 0);
  const autoNomor = nomorSurat || `027/${proj.id || '01'}/${user?.idSatker || '426'}/${new Date().getFullYear()}`;

  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<style>
  body { font-family: Arial, sans-serif; font-size: 12px; color: #111; margin: 36px; line-height: 1.5; }
  h1 { font-size: 16px; text-align: center; text-transform: uppercase; margin-bottom: 4px; }
  .sub { text-align: center; font-size: 11px; color: #444; margin-bottom: 20px; border-bottom: 2px solid #000; padding-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th, td { border: 1px solid #333; padding: 6px 8px; text-align: left; }
  th { background: #f3f4f6; }
  .sign { margin-top: 36px; text-align: right; }
</style>
</head>
<body>
  <h1>${escapeHtml(docTitle)}</h1>
  <div class="sub">${satker} • ${escapeHtml(user?.perangkatDaerah || 'Kabupaten Probolinggo')}</div>
  <table>
    <tr><th width="30%">Nomor Dokumen</th><td>${escapeHtml(autoNomor)}</td></tr>
    <tr><th width="30%">Nama Paket</th><td>${name}</td></tr>
    <tr><th>ID Paket</th><td>#${escapeHtml(proj.id || '-')}</td></tr>
    <tr><th>Metode Pengadaan</th><td>E-Purchasing (Katalog Elektronik)</td></tr>
    <tr><th>Nilai Pagu / Negosiasi</th><td>${total}</td></tr>
    <tr><th>Tanggal Dokumen</th><td>${today}</td></tr>
  </table>
  <div class="sign">
    <div>Probolinggo, ${today}</div>
    <br/><br/><br/>
    <div><strong>${ppkName}</strong></div>
  </div>
</body>
</html>`;
}

async function handleSendToPP(ctx, sess) {
  const draft = sess.draft;
  if (!draft || !draft.pack) {
    await ctx.reply('⚠️ Tidak ada draft paket aktif. Mulai dengan /paket.');
    return;
  }

  try {
    const firstSurvey = draft.surveyResults?.[0] || {};
    const payload = {
      name: draft.pack.nama_paket || draft.pack.packName || `Paket ${draft.kodeRup}`,
      satker_id: sess.user?.idSatker || '',
      total_budget: Number(draft.pack.pagu_sirup || draft.pack.pagu || draft.pack.total_pagu || 0),
      status: 'Siap Diproses PP',
      description: JSON.stringify({
        kodeRup: draft.kodeRup,
        location: draft.location,
        timeline: draft.timeline,
        survey: firstSurvey,
        source: 'telegram_bot',
      }),
    };
    const { data } = await apiClient.api.post('/api/projects', payload);
    const projId = data?.id || data?.project?.id;
    draft.projectId = projId;

    const kb = new InlineKeyboard();
    if (projId) {
      kb.text('📄 Cetak Paket PDF (.zip)', `pp_pdf:${projId}`).row();
      kb.text('✓ Tandai Paket Selesai', `pp_done:${projId}`);
    }

    await ctx.reply(
      `✅ Paket berhasil disimpan & diteruskan ke PP${projId ? ` (ID #${projId})` : ''}.\nPP dapat melanjutkan proses atau mencetak dokumen di bawah ini:`,
      { reply_markup: kb }
    );
  } catch (err) {
    await ctx.reply('❌ Gagal menyimpan paket: ' + (err.response?.data?.error || err.message));
  }
}

async function handleOpenProject(ctx, sess, projId) {
  try {
    const { data: proj } = await apiClient.api.get(`/api/projects/${projId}`);
    const kb = new InlineKeyboard()
      .text('📄 Cetak Paket PDF (.zip)', `pp_pdf:${projId}`)
      .row()
      .text('✓ Tandai Paket Selesai', `pp_done:${projId}`);

    await ctx.reply(
      `📦 *Detail Paket #${proj.id}*\n` +
      `• Nama: *${proj.name || '-'}*\n` +
      `• Pagu: *${formatRp(proj.total_budget)}*\n` +
      `• Status: *${proj.status || 'Draft'}*`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  } catch (err) {
    await ctx.reply('❌ Gagal memuat paket: ' + (err.response?.data?.error || err.message));
  }
}

async function handleGeneratePdfZip(ctx, sess, projId) {
  await ctx.reply('⏳ Sedang merender PDF (Nota Dinas, DPP, BAHP) dan mengemas ke `.zip`...', { parse_mode: 'Markdown' });
  try {
    const { data: proj } = await apiClient.api.get(`/api/projects/${projId}`);
    const docs = [
      { filename: `01_Nota_Dinas_Paket_${projId}.pdf`, title: 'Nota Dinas Persiapan Pengadaan' },
      { filename: `02_DPP_Paket_${projId}.pdf`, title: 'Dokumen Persiapan Pengadaan (DPP)' },
      { filename: `03_BAHP_Paket_${projId}.pdf`, title: 'Berita Acara Hasil Pemilihan (BAHP)' },
    ];

    const zip = new JSZip();
    const nomorSurat = sess.draft?.nomorSurat || '';
    for (const d of docs) {
      const html = buildDocumentHtml(d.title, proj, sess.user, nomorSurat);
      const pdfBuf = await apiClient.renderPdf(html);
      zip.file(d.filename, pdfBuf);
    }

    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer' });
    await ctx.replyWithDocument(new InputFile(zipBuffer, `Dokumen_PBJ_Paket_${projId}.zip`), {
      caption: `📎 Bundel PDF resmi untuk Paket #${projId} siap ditandatangani.`,
    });
  } catch (err) {
    await ctx.reply('❌ Gagal membuat PDF ZIP: ' + (err.response?.data?.error || err.message));
  }
}

async function handleMarkComplete(ctx, sess, projId) {
  try {
    await apiClient.updateProject(projId, { status: 'Selesai' });
    await ctx.reply(`🎉 Paket #${projId} resmi ditandai *Selesai* dan tercatat di Laporan Realisasi Anggaran.`, {
      parse_mode: 'Markdown',
    });
  } catch (err) {
    await ctx.reply('❌ Gagal memperbarui status paket: ' + (err.response?.data?.error || err.message));
  }
}

module.exports = {
  buildDocumentHtml,
  handleSendToPP,
  handleOpenProject,
  handleGeneratePdfZip,
  handleMarkComplete,
};
