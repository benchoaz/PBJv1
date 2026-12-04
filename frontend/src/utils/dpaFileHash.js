/**
 * Compute SHA-256 hex digest of a File's contents (independent of filename).
 * Falls back to size+lastModified signature if Web Crypto subtle is unavailable.
 */
export async function computeFileSha256(file) {
  if (!file) return '';
  try {
    if (window?.crypto?.subtle) {
      const buffer = await file.arrayBuffer();
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(hashBuffer))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below
  }
  return `fallback_${file.size}_${file.lastModified}`;
}

export async function getUploadedDpaHashes(satkerId, year = new Date().getFullYear()) {
  if (!satkerId) return {};
  try {
    const res = await fetch(`/api/settings/dpa_uploaded_hashes_${satkerId}_${year}`);
    if (!res.ok) return {};
    const data = await res.json();
    if (!data?.value) return {};
    const parsed = JSON.parse(data.value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function recordUploadedDpaHash(satkerId, year = new Date().getFullYear(), hash, meta = {}) {
  if (!satkerId || !hash) return;
  try {
    const existing = await getUploadedDpaHashes(satkerId, year);
    const updated = {
      ...existing,
      [hash]: {
        fileName: meta.fileName || '',
        accountsCount: meta.accountsCount || 0,
        uploadedAt: new Date().toISOString(),
      },
    };
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: `dpa_uploaded_hashes_${satkerId}_${year}`,
        value: JSON.stringify(updated),
      }),
    });
  } catch {
    // Non-blocking metadata save
  }
}
