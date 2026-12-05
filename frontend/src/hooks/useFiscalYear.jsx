import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useAuth } from './useAuth';

const STORAGE_KEY = 'pbj_active_fiscal_year';

const FiscalYearContext = createContext(null);

export function FiscalYearProvider({ children }) {
  const { user } = useAuth();
  const satkerId = user?.idSatker || '';
  const currentCalendarYear = new Date().getFullYear();

  const [activeYear, setActiveYearState] = useState(() => {
    const saved = parseInt(localStorage.getItem(STORAGE_KEY) || '', 10);
    return saved > 2000 ? saved : currentCalendarYear;
  });

  const [availableYears, setAvailableYears] = useState(() => {
    const set = new Set([currentCalendarYear, currentCalendarYear + 1, 2026]);
    return Array.from(set).sort((a, b) => b - a);
  });

  const [yearStatuses, setYearStatuses] = useState({});

  const refreshFiscalYears = useCallback(async () => {
    try {
      const qs = satkerId ? `?satker_id=${encodeURIComponent(satkerId)}` : '';
      const res = await fetch(`/api/fiscal-years${qs}`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.years) && data.years.length > 0) {
        const merged = new Set([...data.years, currentCalendarYear, currentCalendarYear + 1, activeYear]);
        setAvailableYears(Array.from(merged).sort((a, b) => b - a));
      }
      if (data.statuses && typeof data.statuses === 'object') {
        setYearStatuses(data.statuses);
      }
    } catch {
      // Ignore network errors when backend is starting
    }
  }, [satkerId, currentCalendarYear, activeYear]);

  useEffect(() => {
    refreshFiscalYears();
  }, [refreshFiscalYears]);

  const setActiveYear = useCallback((year) => {
    const num = parseInt(year, 10);
    if (!num || num < 2000) return;
    localStorage.setItem(STORAGE_KEY, String(num));
    setActiveYearState(num);
  }, []);

  const toggleYearAuditLock = useCallback(async (year, nextStatus) => {
    const res = await fetch('/api/fiscal-years/status', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-User-Role': user?.role || '',
        'X-User-Satker': user?.idSatker || '',
      },
      body: JSON.stringify({
        satker_id: satkerId || 'global',
        tahun: Number(year),
        status: nextStatus,
      }),
    });
    if (!res.ok) {
      const msg = await res.text();
      throw new Error(msg || 'Gagal mengubah status kunci tahun anggaran');
    }
    const data = await res.json();
    if (data.statuses) {
      setYearStatuses(data.statuses);
    }
    return data;
  }, [satkerId, user]);

  const isAuditLocked = String(yearStatuses[String(activeYear)] || '').toUpperCase() === 'AUDIT_LOCKED';

  return (
    <FiscalYearContext.Provider
      value={{
        activeYear,
        setActiveYear,
        availableYears,
        yearStatuses,
        isAuditLocked,
        refreshFiscalYears,
        toggleYearAuditLock,
      }}
    >
      {children}
    </FiscalYearContext.Provider>
  );
}

export function useFiscalYear() {
  const ctx = useContext(FiscalYearContext);
  if (!ctx) {
    const fallbackYear = parseInt(localStorage.getItem(STORAGE_KEY) || '', 10) || new Date().getFullYear();
    return {
      activeYear: fallbackYear,
      setActiveYear: () => {},
      availableYears: [fallbackYear, fallbackYear + 1],
      yearStatuses: {},
      isAuditLocked: false,
      refreshFiscalYears: () => {},
      toggleYearAuditLock: async () => {},
    };
  }
  return ctx;
}
