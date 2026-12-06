const test = require('node:test');
const assert = require('node:assert/strict');
const { getSession, lockSession } = require('../src/sessionStore');
const { detectIntent } = require('../src/aiRouter');
const { extractMakParts, classifyProcurementMethod } = require('../src/ppkFlow');
const { buildDocumentHtml } = require('../src/ppFlow');

test('sessionStore initializes and locks properly', () => {
  const s = getSession('12345');
  assert.equal(s.telegramId, '12345');
  assert.equal(s.unlocked, false);

  s.unlocked = true;
  s.user = { name: 'Tester' };
  lockSession('12345');
  assert.equal(s.unlocked, false);
  assert.equal(s.authStep, 'NEED_RECONNECT_OTP');
});

test('aiRouter detects deterministic intents without AI key', async () => {
  const p = await detectIntent('Mau belanja snack rapat', 'PPK');
  assert.equal(p.tool, 'list_sirup_packages');

  const m = await detectIntent('/masuk', 'PP');
  assert.equal(m.tool, 'list_incoming_packages');

  const st = await detectIntent('/status', 'ADMIN');
  assert.equal(st.tool, 'check_system_status');
});

test('extractMakParts splits combined SIRUP MAK cleanly', () => {
  const parts = extractMakParts('7.01.01.2.09.0006.5.1.02.03.002.00405.');
  assert.equal(parts.subCode, '7.01.01.2.09.0006');
  assert.equal(parts.rekeningCode, '5.1.02.03.002.00405');
});

test('buildDocumentHtml escapes HTML and includes package metadata', () => {
  const html = buildDocumentHtml('BAHP', { id: 13, name: 'Servis <PC>', total_budget: 1750000 }, { name: 'Andi', department: 'Kecamatan Besuk' });
  assert.ok(html.includes('BAHP'));
  assert.ok(html.includes('Servis &lt;PC&gt;'));
  assert.ok(html.includes('Kecamatan Besuk'));
});

test('classifyProcurementMethod allows E-Purchasing and gives advice for other methods', () => {
  const ep = classifyProcurementMethod({ metode_pengadaan: 'E-Purchasing', pagu: 50000000 });
  assert.equal(ep.isEPurchasing, true);

  const pl = classifyProcurementMethod({ metode_pengadaan: 'Pengadaan Langsung', pagu: 8000000 });
  assert.equal(pl.isEPurchasing, false);
  assert.ok(pl.advice.includes('Nota/Kuitansi'));

  const sw = classifyProcurementMethod({ metode_pengadaan: 'Swakelola', pagu: 25000000 });
  assert.equal(sw.isEPurchasing, false);
  assert.ok(sw.advice.includes('Swakelola'));
});
