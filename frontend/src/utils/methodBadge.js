/**
 * Returns display label and Tailwind classes for a procurement method badge.
 * Highlights "Pengadaan Langsung" and "Dikecualikan" in red so users notice them immediately.
 */
export function getMethodBadgeInfo(method) {
  const label = (method || 'E-Purchasing').trim() || 'E-Purchasing';
  const normalized = label.toLowerCase();
  const isAlertMethod =
    normalized.includes('pengadaan langsung') || normalized.includes('dikecualikan');

  return {
    label,
    isAlertMethod,
    badgeClass: isAlertMethod
      ? 'bg-rose-50 text-rose-700 border border-rose-200 font-semibold'
      : 'bg-slate-100 text-slate-600 border border-slate-200 font-medium',
    dotClass: isAlertMethod ? 'bg-rose-500' : 'bg-slate-400',
  };
}
