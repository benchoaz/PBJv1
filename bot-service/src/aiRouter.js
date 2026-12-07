const axios = require('axios');
const { getBotAiConfig } = require('./aiConfigStore');

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_sirup_packages',
      description: 'Cari dan tampilkan daftar paket RUP/SIRUP sesuai kebutuhan belanja user.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Kata kunci kebutuhan belanja, misal laptop, snack, servis komputer' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pick_sirup',
      description: 'Pilih paket SIRUP berdasarkan kode RUP untuk dicek DPA dan RAK-nya.',
      parameters: {
        type: 'object',
        properties: {
          kode_rup: { type: 'string', description: 'Kode RUP SIRUP' },
        },
        required: ['kode_rup'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'set_delivery_options',
      description: 'Atur lokasi pengiriman atau waktu pelaksanaan pada draft paket aktif.',
      parameters: {
        type: 'object',
        properties: {
          location: { type: 'string', description: 'Alamat atau kecamatan tujuan pengiriman' },
          timeline: { type: 'string', description: 'Waktu pelaksanaan, misal 1 Hari, 2 Hari Kalender, 30 Hari Kerja' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_survey',
      description: 'Jalankan survei e-Katalog otomatis dan evaluasi jarak penyedia untuk draft paket aktif.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'send_to_pp',
      description: 'Setujui hasil survei dan kirim paket ke Pejabat Pengadaan (PP).',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_incoming_packages',
      description: 'Tampilkan daftar paket pengadaan yang sudah masuk atau siap diproses oleh PP.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_pdf_zip',
      description: 'Cetak dan kirim bundel PDF (Nota Dinas, DPP, BAHP) dalam bentuk ZIP untuk ID paket tertentu.',
      parameters: {
        type: 'object',
        properties: {
          project_id: { type: 'string', description: 'ID paket pengadaan' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recommend_activity',
      description: 'Rekomendasikan kegiatan, sub kegiatan, nomor SIRUP, dan anggaran yang paling tepat untuk suatu acara atau kebutuhan.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'Pertanyaan atau deskripsi acara/kegiatan dari user' },
        },
        required: ['question'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_system_status',
      description: 'Periksa status layanan sistem PBJv1 (API, Survey Service) untuk Admin/monitoring.',
      parameters: { type: 'object', properties: {} },
    },
  },
];

/**
 * Parse natural user text with short multi-turn context into a tool call or conversational reply.
 */
async function detectIntent(text, userRole, sess = null) {
  const clean = String(text || '').trim();
  const lower = clean.toLowerCase();

  // Deterministic fast paths
  if (/\b(acara|kegiatan apa|sub\s*kegiatan|sub\s*giat apa|pakai anggaran|rekomendasi kegiatan)\b/i.test(lower)) {
    return { tool: 'recommend_activity', args: { question: clean } };
  }
  if (lower.startsWith('/paket') || /\b(belanja|butuh|pengadaan|paket|sirup|cari|mau beli|servis|sub giat|aset)\b/i.test(lower)) {
    return { tool: 'list_sirup_packages', args: { query: clean.replace(/^\/paket\s*/i, '') } };
  }
  const locMatch = clean.match(/^(?:lokasi|alamat|tujuan|kirim\s*ke)\s*[:\-]?\s*(.+)$/i);
  if (locMatch) {
    return { tool: 'set_delivery_options', args: { location: locMatch[1].trim() } };
  }
  const vendorMatch = clean.match(/^(?:penyedia|vendor|toko|link)\s*[:\-]?\s*(.+)$/i);
  if (vendorMatch || /https?:\/\/katalog\.inaproc\.id\S+/i.test(clean)) {
    return { tool: 'set_vendor_target', args: { targetVendor: vendorMatch ? vendorMatch[1].trim() : clean } };
  }
  const qtyMatch = clean.match(/^(?:ubah|edit|ganti)?\s*(?:qty|jumlah|volume)\s*(?:item\s*#?(\d+)\s*)?(?:jadi|ke|=)?\s*(\d+)$/i);
  if (qtyMatch) {
    return { tool: 'edit_item_qty', args: { itemNo: qtyMatch[1] ? Number(qtyMatch[1]) : 1, qty: Number(qtyMatch[2]) } };
  }
  const nomorMatch = clean.match(/^(?:nomor|no\.?)\s*(?:surat|dpp|bahp)?\s*[:\-]?\s*(.+)$/i);
  if (nomorMatch) {
    return { tool: 'set_nomor_surat', args: { nomor: nomorMatch[1].trim() } };
  }
  if (/^(mulai\s*)?survei\b/i.test(lower)) {
    return { tool: 'run_survey', args: {} };
  }
  if (/^(kirim\s*ke\s*pp|setuju|lanjut\s*pp)\b/i.test(lower)) {
    return { tool: 'send_to_pp', args: {} };
  }
  if (/^(cetak|buat)\s*(bahp|pdf|dokumen)/i.test(lower)) {
    const idMatch = clean.match(/\b(\d+)\b/);
    return { tool: 'generate_pdf_zip', args: { project_id: idMatch ? idMatch[1] : String(sess?.draft?.projectId || '') } };
  }
  if (lower.startsWith('/masuk') || /\b(paket masuk|daftar proyek|proses pp)\b/i.test(lower)) {
    return { tool: 'list_incoming_packages', args: {} };
  }
  if (lower.startsWith('/status') || /\b(status sistem|cek server|health)\b/i.test(lower)) {
    return { tool: 'check_system_status', args: {} };
  }

  const cfg = getBotAiConfig();
  const aiKey = cfg.apiKey;
  const aiUrl = cfg.apiUrl || 'https://api.openai.com/v1/chat/completions';
  if (!aiKey) {
    const tip = lower.startsWith('/')
      ? `Perintah "${clean}" tidak dikenali.\n`
      : '';
    return {
      tool: null,
      reply:
        tip +
        '💡 Saya belum memahami maksud pesan Anda. Contoh yang bisa diketik:\n' +
        '• "Mau beli snack 50 orang"\n' +
        '• "Cek sub giat aset desa"\n' +
        '• Atau gunakan: /paket, /masuk, /opd, /status, /bantuan',
    };
  }

  const history = Array.isArray(sess?.history) ? sess.history.slice(-8) : [];
  const draftContext = sess?.draft
    ? `Draft aktif: RUP ${sess.draft.kodeRup || '-'}, projectId ${sess.draft.projectId || '-'}, lokasi ${sess.draft.location || '-'}, waktu ${sess.draft.timeline || '-'}.`
    : 'Belum ada draft paket aktif.';

  try {
    const { data } = await axios.post(
      aiUrl,
      {
        model: cfg.model || 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content: `Anda adalah Asisten AI PBJv1 untuk role ${userRole || 'PPK'}. ${draftContext} Pilih tool yang paling tepat atau jawab singkat dan ramah dalam Bahasa Indonesia.`,
          },
          ...history,
          { role: 'user', content: clean },
        ],
        tools: TOOLS,
        tool_choice: 'auto',
      },
      { headers: { Authorization: `Bearer ${aiKey}` }, timeout: 15000 }
    );
    const msg = data?.choices?.[0]?.message;
    const tc = msg?.tool_calls?.[0];
    if (sess) {
      sess.history = [...history, { role: 'user', content: clean }].slice(-8);
    }
    if (tc) {
      return {
        tool: tc.function.name,
        args: JSON.parse(tc.function.arguments || '{}'),
      };
    }
    const reply = msg?.content || 'Silakan gunakan /paket untuk mulai.';
    if (sess) {
      sess.history = [...sess.history, { role: 'assistant', content: reply }].slice(-8);
    }
    return { tool: null, reply };
  } catch {
    return { tool: null, reply: 'Silakan ketik kebutuhan belanja atau gunakan /paket, /masuk, /opd, /status.' };
  }
}

async function askAiActivityRecommendation(question, sirupList = [], dpaList = []) {
  const cfg = getBotAiConfig();
  const aiKey = cfg.apiKey;
  const aiUrl = cfg.apiUrl || 'https://api.openai.com/v1/chat/completions';

  const compactSirup = (sirupList || []).slice(0, 25).map((s) => ({
    kodeRup: s.kodeRup || s.kode_rup || s.id,
    namaPaket: s.namaPaket || s.nama_paket || s.name || '-',
    pagu: s.pagu || s.jumlahPagu || 0,
    subKegiatan: s.subKegiatan || s.sub_kegiatan || '',
  }));

  const compactDpa = (dpaList || []).slice(0, 20).map((d) => ({
    subKegiatan: d.sub_kegiatan || d.subKegiatan || '-',
    uraian: d.uraian || d.nama_rekening || '-',
    pagu: d.pagu || d.jumlah || 0,
  }));

  if (!aiKey) {
    return {
      usedAi: false,
      text:
        '💡 *AI_API_KEY* belum diset di `bot-service/.env`, sehingga saya hanya bisa mencocokkan kata kunci sederhana.\n' +
        'Silakan salin OpenAI API Key Anda ke `bot-service/.env` agar bot bisa menganalisis konteks acara secara cerdas.',
      matchedKodes: compactSirup.slice(0, 3).map((s) => String(s.kodeRup)).filter(Boolean),
    };
  }

  try {
    const { data } = await axios.post(
      aiUrl,
      {
        model: cfg.model || 'gpt-4o-mini',
        messages: [
          {
            role: 'system',
            content:
              'Anda adalah Asisten Ahli PBJ Pemerintah (PBJv1). Berdasarkan daftar paket SIRUP dan akun DPA berikut, rekomendasikan Kegiatan/Sub Kegiatan, No. SIRUP, dan anggaran yang paling relevan dengan pertanyaan user. Jawab ringkas, jelas, humanis dalam Bahasa Indonesia, dan sebutkan kode RUP yang cocok.',
          },
          {
            role: 'user',
            content: `Pertanyaan user: "${question}"\n\nDaftar SIRUP:\n${JSON.stringify(compactSirup)}\n\nDaftar DPA:\n${JSON.stringify(compactDpa)}`,
          },
        ],
      },
      { headers: { Authorization: `Bearer ${aiKey}` }, timeout: 20000 }
    );
    const reply = data?.choices?.[0]?.message?.content?.trim() || 'Belum ada rekomendasi yang cocok.';
    const matchedKodes = compactSirup
      .map((s) => String(s.kodeRup))
      .filter((k) => k && reply.includes(k))
      .slice(0, 3);
    return { usedAi: true, text: reply, matchedKodes };
  } catch (err) {
    return {
      usedAi: false,
      text: `⚠️ Gagal menghubungi AI (${err.message}). Berikut beberapa paket SIRUP yang tersedia:`,
      matchedKodes: compactSirup.slice(0, 3).map((s) => String(s.kodeRup)).filter(Boolean),
    };
  }
}

module.exports = { detectIntent, TOOLS, askAiActivityRecommendation };
