const CACHE_KEY = 'pbj_users_cache';

export const DEFAULT_DEMO_USERS = [
  {
    id: 1,
    name: 'Beni (Super Admin)',
    nip: 'admin',
    role: 'Admin',
    perangkatDaerah: 'Pemerintah Daerah Kabupaten Probolinggo',
    department: 'Unit Kerja Pengadaan Barang/Jasa (UKPBJ)',
    idSatker: '308386',
    password: 'admin',
    isActive: true,
    inactiveReason: '',
  },
  {
    id: 2,
    name: 'Handik H., M.Si (PPK)',
    nip: '197909102002121004',
    role: 'PPK',
    perangkatDaerah: 'Pemerintah Daerah Kabupaten Probolinggo',
    department: 'Kecamatan Besuk',
    idSatker: '67081',
    password: 'admin',
    isActive: true,
    inactiveReason: '',
  },
  {
    id: 3,
    name: 'Beni T. W., S.Kom (PP)',
    nip: '198205192010011010',
    role: 'PP',
    perangkatDaerah: 'Pemerintah Daerah Kabupaten Probolinggo',
    department: 'Kecamatan Kraksaan',
    idSatker: '67076',
    password: 'admin',
    isActive: true,
    inactiveReason: '',
  },
];

export function getCachedUsers() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  saveCachedUsers(DEFAULT_DEMO_USERS);
  return DEFAULT_DEMO_USERS;
}

export function saveCachedUsers(users) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(users));
  } catch {
    // ignore storage errors
  }
}

export async function loadUsers() {
  try {
    const res = await fetch('/api/users');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        saveCachedUsers(data);
        return { users: data, offline: false };
      }
    }
  } catch {
    // fallback to localStorage
  }
  return { users: getCachedUsers(), offline: true };
}

export async function createUserRecord(payload) {
  const normalized = {
    isActive: true,
    inactiveReason: '',
    ...payload,
    name: (payload.name || '').trim(),
    nip: (payload.nip || '').trim(),
  };

  try {
    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(normalized),
    });
    if (res.ok) {
      const created = await res.json();
      const current = getCachedUsers();
      saveCachedUsers([...current, created]);
      return { user: created, offline: false };
    }
  } catch {
    // fallback to localStorage
  }

  const current = getCachedUsers();
  const nextId = current.reduce((max, u) => Math.max(max, Number(u.id) || 0), 0) + 1;
  const localUser = { id: nextId, ...normalized };
  saveCachedUsers([...current, localUser]);
  return { user: localUser, offline: true };
}

export async function updateUserRecord(id, payload) {
  try {
    const res = await fetch(`/api/users/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const updated = await res.json();
      const current = getCachedUsers();
      saveCachedUsers(current.map(u => (String(u.id) === String(id) ? { ...u, ...updated } : u)));
      return { user: updated, offline: false };
    }
  } catch {
    // fallback to localStorage
  }

  const current = getCachedUsers();
  let updatedLocal = null;
  const next = current.map(u => {
    if (String(u.id) !== String(id)) return u;
    updatedLocal = { ...u, ...payload };
    return updatedLocal;
  });
  saveCachedUsers(next);
  return { user: updatedLocal, offline: true };
}

export async function deleteUserRecord(id) {
  try {
    const res = await fetch(`/api/users/${id}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const current = getCachedUsers();
      saveCachedUsers(current.filter(u => String(u.id) !== String(id)));
      return { offline: false };
    }
  } catch {
    // fallback to localStorage
  }

  const current = getCachedUsers();
  saveCachedUsers(current.filter(u => String(u.id) !== String(id)));
  return { offline: true };
}

/**
 * Resolve the active official (PPK / PP) for a given satker/department.
 * Inactive users (e.g., transferred / pindah tugas) are excluded unless no active user exists.
 */
export function resolveActiveOfficial(usersList, targetRole, satkerId, packDept) {
  if (!Array.isArray(usersList) || usersList.length === 0) return null;
  const roleUsers = usersList.filter(u => (u.role || '').toUpperCase() === targetRole.toUpperCase());
  if (roleUsers.length === 0) return null;

  const activeUsers = roleUsers.filter(u => u.isActive !== false);
  const pool = activeUsers.length > 0 ? activeUsers : roleUsers;

  const deptLower = (packDept || '').toLowerCase();
  const match = pool.find(u => {
    if (satkerId && u.idSatker && (u.idSatker === satkerId || u.idSatker.includes(satkerId))) {
      return true;
    }
    if (deptLower && u.department && (u.department.toLowerCase().includes(deptLower) || deptLower.includes(u.department.toLowerCase()))) {
      return true;
    }
    return false;
  });

  return match || pool[0] || null;
}
