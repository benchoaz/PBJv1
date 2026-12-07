require('dotenv').config();
const { Bot, InlineKeyboard } = require('grammy');
const { getSession, lockSession } = require('./sessionStore');
const apiClient = require('./apiClient');
const { detectIntent, askAiActivityRecommendation } = require('./aiRouter');
const { startConfigServer, setBotUsername } = require('./aiConfigStore');
const { handlePickSirup, handleRunSurvey } = require('./ppkFlow');
const { handleSendToPP, handleOpenProject, handleGeneratePdfZip, handleMarkComplete } = require('./ppFlow');

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('TELEGRAM_BOT_TOKEN belum diset di .env');
  process.exit(1);
}

const bot = new Bot(token);

const STOP_WORDS = new Set([
  'saya', 'aku', 'mau', 'ingin', 'butuh', 'beli', 'belanja', 'cek', 'lihat', 'tampilkan',
  'daftar', 'paket', 'sirup', 'pengadaan', 'cari', 'carikan', 'tolong', 'dong', 'ada',
  'orang', 'unit', 'buah', 'pcs', 'kotak', 'sub', 'giat', 'kegiatan', 'yang', 'untuk',
  'di', 'ke', 'dari', 'dan', 'atau', 'dengan', 'pada', 'ini', 'itu', 'ya',
]);

function extractSearchKeywords(rawQuery) {
  const words = String(rawQuery || '')
    .toLowerCase()
    .split(/[\s,./?!()-]+/)
    .filter(w => w.length >= 2 && !/^\d+$/.test(w) && !STOP_WORDS.has(w));
  const expanded = new Set(words);
  if (expanded.has('snack') || expanded.has('konsumsi')) {
    expanded.add('makanan');
    expanded.add('minuman');
  }
  if (expanded.has('servis') || expanded.has('service')) {
    expanded.add('pemeliharaan');
  }
  if (expanded.has('pc') || expanded.has('laptop')) {
    expanded.add('komputer');
  }
  return Array.from(expanded);
}

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 11) return 'Selamat pagi';
  if (hour >= 11 && hour < 15) return 'Selamat siang';
  if (hour >= 15 && hour < 18) return 'Selamat sore';
  return 'Selamat malam';
}

function buildRoleKeyboard(role) {
  const kb = new InlineKeyboard();
  const r = String(role || '').toUpperCase();
  if (r === 'PPK') {
    kb.text('📦 Cek Paket SIRUP', 'quick_cmd:paket').text('🏢 Ganti OPD', 'quick_cmd:opd').row();
  } else if (r === 'PP') {
    kb.text('📥 Paket Masuk', 'quick_cmd:masuk').text('🏢 Ganti OPD', 'quick_cmd:opd').row();
  } else if (r === 'ADMIN') {
    kb.text('🩺 Cek Status Sistem', 'quick_cmd:status').text('📦 Cek Paket', 'quick_cmd:paket').row();
  }
  kb.text('🔒 Kunci Sesi', 'quick_cmd:kunci');
  return kb;
}

async function sendHumanWelcome(ctx, user, prefix = '🔓 Sesi aktif!') {
  const greeting = getTimeGreeting();
  const role = String(user?.role || 'USER').toUpperCase();
  const dept = user?.department ? ` — ${user.department}` : '';
  const roleHint =
    role === 'PPK'
      ? 'Anda bisa langsung ketik kebutuhan belanja (misal: _"Mau servis komputer 5 unit"_) atau pilih menu di bawah:'
      : role === 'PP'
      ? 'Anda bisa langsung cek paket masuk dari PPK atau pilih menu di bawah:'
      : 'Anda masuk sebagai Admin. Silakan pantau sistem atau pilih menu di bawah:';

  await ctx.reply(
    `${prefix}\n\n${greeting}, *${user?.name || 'Bapak/Ibu'}*! 👋\nPeran terverifikasi: *${role}*${dept}\n\n${roleHint}`,
    { parse_mode: 'Markdown', reply_markup: buildRoleKeyboard(role) }
  );
}

function formatRp(num) {
  return 'Rp ' + Number(num || 0).toLocaleString('id-ID');
}

function getUserSatkerIds(user) {
  return String(user?.idSatker || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function getActiveSatkerId(sess) {
  const ids = getUserSatkerIds(sess.user);
  if (sess.activeSatkerId && ids.includes(sess.activeSatkerId)) {
    return sess.activeSatkerId;
  }
  return ids[0] || '';
}

async function promptSatkerPicker(ctx, sess) {
  const ids = getUserSatkerIds(sess.user);
  const kb = new InlineKeyboard();
  ids.forEach((id, idx) => {
    const activeMark = id === getActiveSatkerId(sess) ? ' ✅' : '';
    kb.text(`OPD #${idx + 1} (Satker ${id})${activeMark}`, `set_satker:${id}`).row();
  });
  await ctx.reply(
    `🏢 Anda memegang *${ids.length} OPD/Satker*.\nPilih Satker aktif yang ingin dikerjakan (atau ketik /opd kapan saja untuk ganti):`,
    { parse_mode: 'Markdown', reply_markup: kb }
  );
}

/**
 * Ensure the Telegram user is bound and PIN-unlocked before running procurement commands.
 */
async function ensureAuthenticated(ctx, sess) {
  if (sess.unlocked && sess.user) return true;

  try {
    const status = await apiClient.getAuthStatus(sess.telegramId);
    if (!status.bound) {
      sess.authStep = 'NEED_BIND';
      await ctx.reply(
        '🔐 Verifikasi Perangkat PBJv1\n\nAkun Telegram ini belum terhubung.\nCara tercepat: login ke Web propbj.web.id lalu scan QR Code di menu Hubungkan Bot Telegram.\nAtau ketik NIP / Email resmi Anda di sini:'
      );
      return false;
    }
    sess.user = status;
    // Bound user whose session timed out (20 min idle) -> send OTP automatically
    try {
      const otpRes = await apiClient.requestReconnectOtp(sess.telegramId);
      sess.authStep = 'NEED_OTP';
      await ctx.reply(
        `⏳ Sesi Anda terkunci karena idle/restart (${status.name}).\n📩 Kode OTP 6 digit telah dikirim ke ${otpRes.masked_email}.\nSilakan ketik kode OTP 6 digit untuk menyambung kembali (atau scan QR ulang di propbj.web.id).`
      );
    } catch (otpErr) {
      sess.authStep = 'CHECK';
      await ctx.reply(
        `⚠️ Sesi terkunci (${status.name}), namun OTP gagal dikirim: ${otpErr.response?.data?.error || otpErr.message}\n\n👉 Solusi: Lengkapi Email Anda di Manajemen User Web, atau langsung scan ulang QR Code di propbj.web.id.`
      );
    }
    return false;
  } catch (err) {
    await ctx.reply('⚠️ Gagal memverifikasi sesi: ' + (err.response?.data?.error || err.message));
    return false;
  }
}

async function handleAuthInput(ctx, sess, text) {
  if (sess.authStep === 'NEED_BIND') {
    try {
      const res = await apiClient.requestOtp(sess.telegramId, text);
      sess.authStep = 'NEED_OTP';
      await ctx.reply(
        `📩 Kode OTP 6 digit telah dikirim ke *${res.masked_email}*.\nMasukkan kode OTP tersebut (berlaku 5 menit):`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      await ctx.reply('❌ ' + (err.response?.data?.error || err.message));
    }
    return true;
  }

  if (sess.authStep === 'NEED_OTP') {
    if (!/^\d{6}$/.test(text)) {
      await ctx.reply(
        'ℹ️ Sesi Anda sedang menunggu kode *OTP 6 digit angka* (contoh: 123456) yang dikirim ke Email Anda.\nJika belum masuk, ketik /kirim_ulang atau scan QR Code baru dari propbj.web.id.'
      );
      return true;
    }
    try {
      const res = await apiClient.verifyOtp(sess.telegramId, text);
      sess.user = res;
      sess.unlocked = true;
      sess.authStep = 'READY';
      await sendHumanWelcome(ctx, res, '🔓 Verifikasi OTP berhasil!');
    } catch (err) {
      await ctx.reply('❌ ' + (err.response?.data?.error || err.message) + '\nKetik /kirim_ulang untuk minta OTP baru, atau scan QR ulang di propbj.web.id.');
    }
    return true;
  }

  if (sess.authStep === 'NEED_SET_PIN') {
    if (!/^\d{6}$/.test(text)) {
      await ctx.reply('⚠️ PIN harus tepat 6 digit angka.');
      return true;
    }
    try {
      await apiClient.setPin(sess.telegramId, text);
      sess.unlocked = true;
      sess.authStep = 'READY';
      await sendHumanWelcome(ctx, sess.user, '🔓 PIN berhasil dibuat & sesi aktif!');
    } catch (err) {
      await ctx.reply('❌ ' + (err.response?.data?.error || err.message));
    }
    return true;
  }

  if (sess.authStep === 'NEED_PIN') {
    if (!/^\d{6}$/.test(text)) {
      await ctx.reply('⚠️ Masukkan PIN 6 digit angka.');
      return true;
    }
    try {
      const res = await apiClient.verifyPin(sess.telegramId, text);
      sess.user = res;
      sess.unlocked = true;
      sess.authStep = 'READY';
      await sendHumanWelcome(ctx, res, '🔓 Selamat datang kembali!');
    } catch (err) {
      await ctx.reply('❌ ' + (err.response?.data?.error || err.message));
    }
    return true;
  }

  return false;
}

async function handleToolExecution(ctx, sess, intent) {
  const user = sess.user;
  const isPPOrAdmin = ['PP', 'ADMIN'].includes(String(user?.role || '').toUpperCase());
  const satkerIds = getUserSatkerIds(user);
  if (isPPOrAdmin && satkerIds.length > 1 && !sess.activeSatkerId && intent.tool !== 'check_system_status') {
    await promptSatkerPicker(ctx, sess);
    return;
  }
  const activeSatkerId = getActiveSatkerId(sess);
  const year = new Date().getFullYear();

  if (intent.tool === 'recommend_activity') {
    const question = intent.args?.question || '';
    const [sirupData, dpaData] = await Promise.all([
      apiClient.getSavedSirup(activeSatkerId, year).catch(() => []),
      apiClient.getDpaAccounts(activeSatkerId, year).catch(() => []),
    ]);
    const sirupList = Array.isArray(sirupData?.packages) ? sirupData.packages : (Array.isArray(sirupData) ? sirupData : []);
    const dpaList = Array.isArray(dpaData?.accounts) ? dpaData.accounts : (Array.isArray(dpaData) ? dpaData : []);

    const rec = await askAiActivityRecommendation(question, sirupList, dpaList);
    const kb = new InlineKeyboard();
    (rec.matchedKodes || []).forEach((kode, idx) => {
      kb.text(`📦 Pilih RUP ${kode}`, `pick_sirup:${kode}`);
      if (idx % 2 === 1) kb.row();
    });
    await ctx.reply(rec.text, {
      parse_mode: 'Markdown',
      ...(rec.matchedKodes?.length ? { reply_markup: kb } : {}),
    });
    return;
  }

  if (intent.tool === 'list_sirup_packages') {
    const rawQuery = (intent.args?.query || '').trim();
    const keywords = extractSearchKeywords(rawQuery);
    const data = await apiClient.getSavedSirup(activeSatkerId, year);
    let list = Array.isArray(data?.packages) ? data.packages : (Array.isArray(data) ? data : []);
    if (keywords.length > 0) {
      list = list
        .map(p => {
          const hay = `${p.nama_paket || p.packName || ''} ${p.no_sirup || p.kode_rup || ''} ${p.mak || ''}`.toLowerCase();
          const hits = keywords.filter(k => hay.includes(k)).length;
          return { p, hits };
        })
        .filter(x => x.hits > 0)
        .sort((a, b) => b.hits - a.hits)
        .map(x => x.p);
    }
    if (list.length === 0) {
      await ctx.reply(`Tidak ditemukan paket SIRUP untuk "${rawQuery || 'semua'}" di Satker ${activeSatkerId} (TA ${year}).`);
      return;
    }
    const top = list.slice(0, 8);
    const kb = new InlineKeyboard();
    let msg = `📋 *Paket SIRUP Satker ${activeSatkerId} (TA ${year})*:\n\n`;
    top.forEach((p, idx) => {
      const nama = p.nama_paket || p.packName || '-';
      const displayRup = p.no_sirup || p.kode_rup || p.kodeRup || '-';
      const pickKey = (p.no_sirup && p.no_sirup !== '-') ? p.no_sirup : `ID_${p.id}`;
      const pagu = formatRp(p.pagu_sirup || p.pagu || p.total_pagu || 0);
      msg += `${idx + 1}. ${nama}\n   RUP: ${displayRup} • ${pagu}\n`;
      kb.text(`Pilih #${idx + 1}`, `pick_sirup:${pickKey}`).row();
    });
    await ctx.reply(msg, { reply_markup: kb });
    return;
  }

  if (intent.tool === 'pick_sirup' && intent.args?.kode_rup) {
    await handlePickSirup(ctx, sess, intent.args.kode_rup);
    return;
  }

  if (intent.tool === 'set_delivery_options') {
    if (!sess.draft) {
      await ctx.reply('⚠️ Pilih paket SIRUP dulu dengan /paket sebelum mengatur lokasi/waktu.');
      return;
    }
    if (intent.args?.location) sess.draft.location = intent.args.location;
    if (intent.args?.timeline) sess.draft.timeline = intent.args.timeline;
    await ctx.reply(
      `✅ Pengaturan diperbarui:\n• Lokasi: ${sess.draft.location}\n• Waktu: ${sess.draft.timeline}`
    );
    return;
  }

  if (intent.tool === 'set_vendor_target') {
    if (!sess.draft) {
      await ctx.reply('⚠️ Pilih paket SIRUP dulu dengan /paket sebelum mengisi penyedia/link.');
      return;
    }
    sess.draft.targetVendor = intent.args?.targetVendor || '';
    await ctx.reply(`✅ Penyedia / Link target diset ke: ${sess.draft.targetVendor}\nKlik "Mulai Survei e-Katalog" atau ketik "mulai survei".`);
    return;
  }

  if (intent.tool === 'edit_item_qty') {
    if (!sess.draft) {
      await ctx.reply('⚠️ Pilih paket SIRUP dulu dengan /paket sebelum mengubah jumlah pesanan.');
      return;
    }
    const idx = Math.max(0, (Number(intent.args?.itemNo) || 1) - 1);
    const newQty = Number(intent.args?.qty) || 1;
    if (sess.draft.items && sess.draft.items[idx]) {
      sess.draft.items[idx].volume = newQty;
      const itemName = sess.draft.items[idx].nama_barang || sess.draft.items[idx].nama || `Item #${idx + 1}`;
      await ctx.reply(`✅ Jumlah pesanan "${itemName}" diubah menjadi ${newQty}.`);
    } else {
      sess.draft.items = [{ nama: sess.draft.pack?.nama_paket || 'Item #1', volume: newQty, harga_satuan: sess.draft.pack?.pagu_sirup || 0 }];
      await ctx.reply(`✅ Jumlah pesanan diset menjadi ${newQty}.`);
    }
    return;
  }

  if (intent.tool === 'set_nomor_surat') {
    if (!sess.draft) sess.draft = {};
    sess.draft.nomorSurat = intent.args?.nomor || '';
    await ctx.reply(`✅ Nomor surat tercatat: ${sess.draft.nomorSurat} (jika tidak diisi manual, sistem otomatis membuatkan nomor saat cetak PDF).`);
    return;
  }

  if (intent.tool === 'run_survey') {
    await handleRunSurvey(ctx, sess);
    return;
  }

  if (intent.tool === 'send_to_pp') {
    await handleSendToPP(ctx, sess);
    return;
  }

  if (intent.tool === 'generate_pdf_zip') {
    const pid = intent.args?.project_id || sess.draft?.projectId;
    if (!pid) {
      await ctx.reply('⚠️ Sebutkan ID paket atau buka paket dari /masuk terlebih dahulu.');
      return;
    }
    await handleGeneratePdfZip(ctx, sess, pid);
    return;
  }

  if (intent.tool === 'list_incoming_packages') {
    const list = await apiClient.getProjects();
    const projects = Array.isArray(list) ? list : (list?.projects || []);
    const filtered = projects.filter(p => !activeSatkerId || String(p.satker_id || p.idSatker || '') === String(activeSatkerId)).slice(0, 8);
    if (filtered.length === 0) {
      await ctx.reply(`Belum ada paket pengadaan aktif untuk Satker ${activeSatkerId || '-'}.`);
      return;
    }
    const kb = new InlineKeyboard();
    let msg = '📦 *Daftar Paket Pengadaan:*\n\n';
    filtered.forEach((p, idx) => {
      msg += `${idx + 1}. *${p.name || p.title || 'Paket #' + p.id}* (${p.status || 'Draft'})\n`;
      kb.text(`Buka #${p.id}`, `open_proj:${p.id}`).row();
    });
    await ctx.reply(msg, { parse_mode: 'Markdown', reply_markup: kb });
    return;
  }

  if (intent.tool === 'check_system_status') {
    let apiOk = '🔴 Offline';
    let surveyOk = '🔴 Offline';
    try { await apiClient.api.get('/health'); apiOk = '🟢 Online'; } catch {}
    try { await apiClient.surveyApi.get('/health'); surveyOk = '🟢 Online'; } catch {}
    await ctx.reply(`🖥️ *Status Layanan PBJv1:*\n• Backend API: ${apiOk}\n• Survey Service: ${surveyOk}`, { parse_mode: 'Markdown' });
    return;
  }

  await ctx.reply(intent.reply || 'Ketik kebutuhan belanja atau gunakan /paket.');
}

bot.command('start', async (ctx) => {
  const sess = getSession(ctx.from.id);
  const payload = String(ctx.match || '').trim();
  if (payload) {
    try {
      const res = await apiClient.verifyPairToken(sess.telegramId, payload);
      sess.user = res;
      sess.unlocked = true;
      sess.authStep = 'READY';
      await ctx.reply(
        `✅ *Perangkat Terhubung via QR!*\n\nSelamat datang, *${res.name}* (${res.role} — ${res.department}).\nSesi Anda langsung aktif. Silakan ketik kebutuhan belanja atau gunakan /paket, /masuk, /status.`,
        { parse_mode: 'Markdown' }
      );
      return;
    } catch (err) {
      await ctx.reply('❌ ' + (err.response?.data?.error || err.message));
      return;
    }
  }
  await ensureAuthenticated(ctx, sess);
});

bot.command('kirim_ulang', async (ctx) => {
  const sess = getSession(ctx.from.id);
  sess.unlocked = false;
  await ensureAuthenticated(ctx, sess);
});

bot.command('bantuan', async (ctx) => {
  await ctx.reply(
    '📖 Panduan Perintah Bot PBJv1:\n' +
    '• /paket — Lihat atau cari paket SIRUP (atau ketik bebas, misal: "mau beli snack rapat")\n' +
    '• /masuk — Lihat paket masuk (khusus PP)\n' +
    '• /opd — Ganti OPD/Satker aktif (khusus PP)\n' +
    '• /status — Cek status server\n' +
    '• /kunci — Kunci sesi bot'
  );
});

bot.command('kunci', async (ctx) => {
  lockSession(ctx.from.id);
  await ctx.reply('🔒 Sesi bot telah dikunci. Ketik pesan apa saja untuk membuka kembali dengan PIN.');
});

bot.command('opd', async (ctx) => {
  const sess = getSession(ctx.from.id);
  if (!(await ensureAuthenticated(ctx, sess))) return;
  const isPPOrAdmin = ['PP', 'ADMIN'].includes(String(sess.user?.role || '').toUpperCase());
  const ids = getUserSatkerIds(sess.user);
  if (!isPPOrAdmin) {
    await ctx.reply(`🏢 Role *${sess.user?.role}* hanya memegang 1 OPD (Satker \`${ids[0] || '-'}\`).`, { parse_mode: 'Markdown' });
    return;
  }
  if (ids.length <= 1) {
    await ctx.reply(`🏢 Anda terdaftar pada 1 Satker: \`${ids[0] || '-'}\`.`, { parse_mode: 'Markdown' });
    return;
  }
  await promptSatkerPicker(ctx, sess);
});

bot.on('message:text', async (ctx) => {
  const sess = getSession(ctx.from.id);
  const text = ctx.message.text.trim();

  if (sess.authStep !== 'CHECK' && !sess.unlocked) {
    await handleAuthInput(ctx, sess, text);
    return;
  }

  const ok = await ensureAuthenticated(ctx, sess);
  if (!ok) return;

  try {
    await ctx.replyWithChatAction('typing').catch(() => {});
    const intent = await detectIntent(text, sess.user?.role, sess);
    await handleToolExecution(ctx, sess, intent);
  } catch (err) {
    await ctx.reply('⚠️ Maaf, terjadi kendala saat memproses permintaan Anda: ' + (err.response?.data?.error || err.message));
  }
});

bot.on('callback_query:data', async (ctx) => {
  await ctx.answerCallbackQuery();
  const sess = getSession(ctx.from.id);
  if (!(await ensureAuthenticated(ctx, sess))) return;

  const data = ctx.callbackQuery.data;
  if (data.startsWith('set_satker:')) {
    const chosenId = data.split(':')[1];
    sess.activeSatkerId = chosenId;
    sess.draft = null;
    await ctx.reply(`🏢 Satker aktif diubah ke \`${chosenId}\`.\nSilakan ketik /paket (PPK) atau /masuk (PP).`, { parse_mode: 'Markdown' });
  } else if (data.startsWith('pick_sirup:')) {
    const kodeRup = data.split(':')[1];
    await handlePickSirup(ctx, sess, kodeRup);
  } else if (data.startsWith('ppk_loc:')) {
    if (sess.draft) sess.draft.location = sess.user?.department || 'Kab. Probolinggo';
    await ctx.reply(`📍 Lokasi pengiriman diset ke: *${sess.draft?.location || 'Kantor Satker'}*`, { parse_mode: 'Markdown' });
  } else if (data.startsWith('ppk_time:')) {
    const t = data.slice('ppk_time:'.length);
    if (sess.draft) sess.draft.timeline = t;
    await ctx.reply(`⏱️ Waktu pelaksanaan diset ke: *${t}*`, { parse_mode: 'Markdown' });
  } else if (data === 'ppk_run_survey') {
    await handleRunSurvey(ctx, sess);
  } else if (data === 'ppk_send_pp') {
    await handleSendToPP(ctx, sess);
  } else if (data.startsWith('open_proj:')) {
    const projId = data.split(':')[1];
    await handleOpenProject(ctx, sess, projId);
  } else if (data.startsWith('pp_pdf:')) {
    const projId = data.split(':')[1];
    await handleGeneratePdfZip(ctx, sess, projId);
  } else if (data.startsWith('pp_done:')) {
    const projId = data.split(':')[1];
    await handleMarkComplete(ctx, sess, projId);
  } else if (data === 'quick_cmd:kunci') {
    lockSession(ctx.from.id);
    await ctx.reply('🔒 Sesi Anda telah dikunci. Ketik pesan apa saja untuk membuka kembali.');
  } else if (data === 'quick_cmd:opd') {
    await promptSatkerPicker(ctx, sess);
  } else if (data.startsWith('quick_cmd:')) {
    const cmd = data.split(':')[1];
    await ctx.replyWithChatAction('typing').catch(() => {});
    const intent = await detectIntent('/' + cmd, sess.user?.role, sess);
    await handleToolExecution(ctx, sess, intent);
  }
});

bot.catch(async (err) => {
  console.error('Bot error:', err.message);
  if (err.ctx && err.ctx.reply) {
    await err.ctx.reply('⚠️ Maaf, sistem sedang mengalami gangguan sesaat. Silakan coba lagi beberapa detik lagi.').catch(() => {});
  }
});

startConfigServer();
bot.api.getMe().then((me) => {
  if (me?.username) setBotUsername(me.username);
}).catch(() => {});
bot.start().catch((err) => {
  console.error('Bot polling error:', err.message);
});
console.log('PBJv1 Telegram Bot Service started');
