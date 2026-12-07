import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { X, QrCode, RefreshCw, ExternalLink, Unlink, CheckCircle2 } from 'lucide-react';

/**
 * Modal for a logged-in user to link their Telegram account via a one-time 5-minute QR Code.
 */
export default function BotPairingModal({ user, onClose }) {
  const [loading, setLoading] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const [pairData, setPairData] = useState(null);
  const [error, setError] = useState('');
  const [botUsernameInput, setBotUsernameInput] = useState('');
  const [unlinking, setUnlinking] = useState(false);
  const [isLinked, setIsLinked] = useState(Boolean(user?.telegramId));

  const generateQr = async () => {
    if (!user?.id) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/bot/auth/pair-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: Number(user.id) || 0,
          nip: user.nip || '',
          username: user.username || '',
          name: user.name || '',
          role: user.role || '',
          department: user.department || '',
          idSatker: user.idSatker || '',
          perangkatDaerah: user.perangkatDaerah || '',
        }),
      });
      const rawText = await res.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(
          res.status === 404
            ? 'Endpoint pairing bot (/api/bot/auth/pair-token) belum aktif di backend yang berjalan saat ini.'
            : `Server mengembalikan respons tidak valid (${res.status}): ${rawText.slice(0, 120)}`
        );
      }
      if (!res.ok) throw new Error(data.error || `Gagal membuat token QR (${res.status})`);
      setPairData(data);
      if (data.bot_username) setBotUsernameInput(data.bot_username);
      let deepLink = data.deep_link;
      if (!deepLink && data.pair_token) {
        for (const cfgUrl of ['http://localhost:3002/api/bot-ai-config', 'http://127.0.0.1:3002/api/bot-ai-config']) {
          try {
            const cfgRes = await fetch(cfgUrl);
            if (cfgRes.ok) {
              const cfg = await cfgRes.json();
              if (cfg.botUsername) {
                setBotUsernameInput(cfg.botUsername);
                deepLink = `https://t.me/${cfg.botUsername}?start=${data.pair_token}`;
                break;
              }
            }
          } catch {
            // ignore
          }
        }
      }
      if (deepLink) {
        setPairData({ ...data, deep_link: deepLink });
        const img = await QRCode.toDataURL(deepLink, { width: 220, margin: 2 });
        setQrUrl(img);
      } else {
        setQrUrl('');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    generateQr();
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || isLinked) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/users/${user.id}`);
        if (!res.ok) return;
        const u = await res.json();
        if (u?.telegramId) {
          setIsLinked(true);
          if (typeof onClose === 'function') onClose();
        }
      } catch {
        // ignore polling error
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [user?.id, isLinked, onClose]);

  const handleSaveBotUsername = async (e) => {
    e.preventDefault();
    const clean = botUsernameInput.trim().replace(/^@/, '');
    if (!clean) return;
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'telegram_bot_username', value: clean }),
    });
    await generateQr();
  };

  const handleUnlink = async () => {
    if (!window.confirm('Putuskan koneksi Telegram dari akun Anda?')) return;
    setUnlinking(true);
    try {
      const res = await fetch(`/api/users/${user.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telegramId: '', resetBotPin: true }),
      });
      if (res.ok) {
        setIsLinked(false);
      }
    } finally {
      setUnlinking(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-800">Hubungkan Bot Telegram</h3>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="text-xs text-slate-600 bg-indigo-50/70 border border-indigo-100 rounded-xl p-3">
            <strong>{user?.name}</strong> ({user?.role} • Satker {user?.idSatker || '-'})
            <p className="mt-1 text-[11px] text-slate-500">
              Scan QR di bawah dari HP untuk langsung terhubung dan aktif. Jika idle 20 menit, bot akan meminta OTP dari Email Anda.
            </p>
          </div>

          {isLinked && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              <span className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                Telegram Sudah Terhubung
              </span>
              <button
                type="button"
                disabled={unlinking}
                onClick={handleUnlink}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 hover:bg-rose-200 font-semibold text-[11px]"
              >
                <Unlink className="w-3 h-3" />
                Putuskan
              </button>
            </div>
          )}

          {error && (
            <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">{error}</div>
          )}

          {loading ? (
            <div className="py-10 text-center text-xs text-slate-400">Membuat QR Code sekali pakai...</div>
          ) : qrUrl ? (
            <div className="flex flex-col items-center space-y-3">
              <img src={qrUrl} alt="QR Hubungkan Bot Telegram" className="w-52 h-52 rounded-xl border border-slate-200 p-2 bg-white shadow-sm" />
              <div className="flex items-center gap-2">
                <a
                  href={pairData.deep_link}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Buka di Telegram
                </a>
                <button
                  type="button"
                  onClick={generateQr}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Perbarui QR
                </button>
              </div>
              <p className="text-[11px] text-slate-400">Berlaku 5 menit (sekali pakai).</p>
            </div>
          ) : pairData ? (
            <div className="space-y-3">
              <form onSubmit={handleSaveBotUsername} className="flex items-center gap-2">
                <input
                  type="text"
                  value={botUsernameInput}
                  onChange={e => setBotUsernameInput(e.target.value)}
                  placeholder="Isi username bot (misal: PBJBesukBot)"
                  className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />
                <button type="submit" className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold">
                  Simpan & Buat QR
                </button>
              </form>
              <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-3">
                Atau kirim perintah ini ke bot Telegram Anda:
                <div className="mt-1 font-mono text-xs text-slate-800 select-all">/start {pairData.pair_token}</div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
}
