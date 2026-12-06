import { useState, useEffect } from 'react'
import * as XLSX from 'xlsx'
import { loadUsers, createUserRecord, updateUserRecord, deleteUserRecord } from '../utils/userStore'
import { useFiscalYear } from '../hooks/useFiscalYear'
import { useAuth } from '../hooks/useAuth'

// Verified against https://sirup.inaproc.id (KLPD Kab. Probolinggo D182)
const PROBOLINGGO_SATKERS = [
  { name: "Unit Kerja Pengadaan Barang/Jasa (UKPBJ)", idSatker: "308386" },
  { name: "Bagian Pengadaan Barang dan Jasa", idSatker: "308386" },
  { name: "Kecamatan Besuk", idSatker: "67081" },
  { name: "Kecamatan Kraksaan", idSatker: "67076" },
  { name: "Kecamatan Dringu", idSatker: "67074" },
  { name: "Kecamatan Paiton", idSatker: "67100" },
  { name: "Kecamatan Gending", idSatker: "67083" },
  { name: "Kecamatan Banyuanyar", idSatker: "67095" },
  { name: "Kecamatan Maron", idSatker: "67094" },
  { name: "Kecamatan Leces", idSatker: "67092" },
  { name: "Kecamatan Tongas", idSatker: "67089" },
  { name: "Kecamatan Sumberasih", idSatker: "67097" },
  { name: "Kecamatan Wonomerto", idSatker: "67091" },
  { name: "Kecamatan Kuripan", idSatker: "67098" },
  { name: "Kecamatan Bantaran", idSatker: "67099" },
  { name: "Kecamatan Sukapura", idSatker: "67093" },
  { name: "Kecamatan Sumber", idSatker: "67087" },
  { name: "Kecamatan Tegalsiwalan", idSatker: "67090" },
  { name: "Kecamatan Gading", idSatker: "67077" },
  { name: "Kecamatan Pakuniran", idSatker: "67101" },
  { name: "Kecamatan Kotaanyar", idSatker: "308403" },
  { name: "Kecamatan Pajarakan", idSatker: "67086" },
  { name: "Kecamatan Tiris", idSatker: "67080" },
  { name: "Kecamatan Krucil", idSatker: "67088" },
  { name: "Kecamatan Krejengan", idSatker: "67084" },
  { name: "Kecamatan Lumbang", idSatker: "67078" },
  { name: "Dinas Kesehatan", idSatker: "66937" },
  { name: "Dinas Pekerjaan Umum dan Penataan Ruang", idSatker: "101213" },
  { name: "Dinas Pendidikan dan Kebudayaan", idSatker: "66932" },
  { name: "Dinas Lingkungan Hidup", idSatker: "101212" },
  { name: "RSUD Waluyojati Kraksaan", idSatker: "66939" },
  { name: "RSUD Tongas", idSatker: "66941" },
  { name: "Dinas Koperasi, Usaha Mikro, Perdagangan Dan Perindustrian", idSatker: "101211" },
  { name: "Badan Perencanaan Pembangunan Daerah", idSatker: "438402" },
  { name: "Badan Perencanaan, Penelitian dan Pengembangan Daerah", idSatker: "66946" },
  { name: "Badan Pengelolaan Pendapatan, Keuangan dan Aset Daerah", idSatker: "101202" },
  { name: "Dinas Perhubungan", idSatker: "66948" },
  { name: "Dinas Pertanian", idSatker: "67112" },
  { name: "Dinas Sosial", idSatker: "66953" },
  { name: "Dinas Pemberdayaan Masyarakat dan Desa", idSatker: "101214" },
  { name: "Dinas Pemberdayaan Perempuan, Perlindungan Anak, Pengendalian Penduduk dan Keluarga Berencana", idSatker: "101216" },
  { name: "Satuan Polisi Pamong Praja", idSatker: "66964" },
  { name: "Dinas Kepemudaan, Olahraga dan Pariwisata", idSatker: "101217" },
  { name: "Dinas Penanaman Modal dan Pelayanan Terpadu Satu Pintu", idSatker: "101218" },
  { name: "Badan Kepegawaian dan Pengembangan Sumber Daya Manusia", idSatker: "67073" },
  { name: "Dinas Komunikasi, Informatika, Statistik dan Persandian", idSatker: "101210" },
  { name: "Dinas Perpustakaan dan Kearsipan", idSatker: "101220" },
  { name: "Dinas Ketahanan Pangan", idSatker: "101209" },
  { name: "Dinas Perikanan", idSatker: "101219" },
  { name: "Dinas Perindustrian dan Perdagangan", idSatker: "487847" },
  { name: "Dinas Kependudukan dan Pencatatan Sipil", idSatker: "66951" },
  { name: "Dinas Perumahan, Kawasan Permukiman dan Pertanahan", idSatker: "308377" },
  { name: "Dinas Tenaga Kerja", idSatker: "101222" },
  { name: "Badan Penanggulangan Bencana Daerah", idSatker: "66955" },
  { name: "Badan Kesatuan Bangsa dan Politik", idSatker: "101201" },
  { name: "Sekretariat Daerah", idSatker: "161560" },
  { name: "Sekretariat DPRD", idSatker: "67053" },
  { name: "Inspektorat", idSatker: "67072" },
  { name: "Bagian Administrasi Pembangunan", idSatker: "308385" },
  { name: "Bagian Administrasi Pemerintahan", idSatker: "308379" },
  { name: "Bagian Hukum", idSatker: "308381" },
  { name: "Bagian Kesejahteraan Rakyat", idSatker: "308383" },
  { name: "Bagian Organisasi", idSatker: "308392" },
  { name: "Bagian Perekonomian dan Sumber Daya Alam", idSatker: "308394" },
  { name: "Bagian Protokol dan Komunikasi Pimpinan", idSatker: "308390" },
  { name: "Bagian Umum", idSatker: "308388" },
  { name: "Kelurahan Kandangjati Kulon", idSatker: "308401" },
  { name: "Kelurahan Kraksaan Wetan", idSatker: "308400" },
  { name: "Kelurahan Patokan", idSatker: "308395" },
  { name: "Kelurahan Semampir", idSatker: "308398" },
  { name: "Kelurahan Sidomukti", idSatker: "308397" },
  { name: "Puskesmas Bago", idSatker: "308351" },
  { name: "Puskesmas Bantaran", idSatker: "308304" },
  { name: "Puskesmas Banyuanyar", idSatker: "308321" },
  { name: "Puskesmas Besuk", idSatker: "308350" },
  { name: "Puskesmas Condong", idSatker: "308334" },
  { name: "Puskesmas Curahtulis", idSatker: "308371" },
  { name: "Puskesmas Dringu", idSatker: "308365" },
  { name: "Puskesmas Gending", idSatker: "308363" },
  { name: "Puskesmas Glagah", idSatker: "308341" },
  { name: "Puskesmas Jabungsisir", idSatker: "308348" },
  { name: "Puskesmas Jorongan", idSatker: "308313" },
  { name: "Puskesmas Klenang Kidul", idSatker: "308323" },
  { name: "Puskesmas Kotaanyar", idSatker: "308345" },
  { name: "Puskesmas Kraksaan", idSatker: "308353" },
  { name: "Puskesmas Krejengan", idSatker: "308354" },
  { name: "Puskesmas Krucil", idSatker: "308330" },
  { name: "Puskesmas Kuripan", idSatker: "308298" },
  { name: "Puskesmas Leces", idSatker: "308309" },
  { name: "Puskesmas Lumbang", idSatker: "308369" },
  { name: "Puskesmas Maron", idSatker: "308359" },
  { name: "Puskesmas Paiton", idSatker: "308347" },
  { name: "Puskesmas Pajarakan", idSatker: "308357" },
  { name: "Puskesmas Pakuniran", idSatker: "308339" },
  { name: "Puskesmas Ranugedang", idSatker: "308328" },
  { name: "Puskesmas Sukapura", idSatker: "308374" },
  { name: "Puskesmas Suko", idSatker: "308361" },
  { name: "Puskesmas Sumber", idSatker: "308375" },
  { name: "Puskesmas Sumberasih", idSatker: "308373" },
  { name: "Puskesmas Tegalsiwalan", idSatker: "308318" },
  { name: "Puskesmas Tiris", idSatker: "308325" },
  { name: "Puskesmas Tongas", idSatker: "308370" },
  { name: "Puskesmas Wangkal", idSatker: "308333" },
  { name: "Puskesmas Wonomerto", idSatker: "308367" }
];

export default function UserManagement() {
  const { activeYear } = useFiscalYear()
  const { user: currentUser } = useAuth()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState('users') // 'users' | 'history'
  const [officialHistory, setOfficialHistory] = useState([])
  const [historyYearFilter, setHistoryYearFilter] = useState('all')
  const [historyRoleFilter, setHistoryRoleFilter] = useState('ALL')

  const [showForm, setShowForm] = useState(false)
  const [currentEditUser, setCurrentEditUser] = useState(null)
  const [replacingUser, setReplacingUser] = useState(null)
  const [isOfflineMode, setIsOfflineMode] = useState(false)
  const [searchSatker, setSearchSatker] = useState('')
  
  // Form states
  const [name, setName] = useState('')
  const [role, setRole] = useState('PPK')
  const [nip, setNip] = useState('')
  const [email, setEmail] = useState('')
  const [perangkatDaerah, setPerangkatDaerah] = useState('Pemerintah Daerah Kabupaten Probolinggo')
  const [department, setDepartment] = useState('')
  const [idSatker, setIdSatker] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isActive, setIsActive] = useState(true)
  const [inactiveReason, setInactiveReason] = useState('')
  const [nomorSk, setNomorSk] = useState('')
  const [tanggalSk, setTanggalSk] = useState('')
  const [effectiveFrom, setEffectiveFrom] = useState(() => new Date().toISOString().slice(0, 10))
  const [handoverYear, setHandoverYear] = useState(activeYear)

  const fetchOfficialHistory = async () => {
    try {
      const params = new URLSearchParams()
      if (historyYearFilter !== 'all') params.set('tahun', String(historyYearFilter))
      if (historyRoleFilter !== 'ALL') params.set('role', historyRoleFilter)
      const qs = params.toString() ? `?${params.toString()}` : ''
      const res = await fetch(`/api/official-history${qs}`)
      if (res.ok) {
        const data = await res.json()
        setOfficialHistory(Array.isArray(data.history) ? data.history : [])
      }
    } catch (e) {
      console.error('Failed to fetch official history', e)
    }
  }

  // Fetch users from backend or local fallback
  const fetchUsers = async () => {
    try {
      setLoading(true)
      const { users: loaded, offline } = await loadUsers()
      setUsers(loaded || [])
      setIsOfflineMode(offline)
    } catch (e) {
      console.error("Failed to fetch users", e)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchUsers()
  }, [])

  useEffect(() => {
    fetchOfficialHistory()
  }, [historyYearFilter, historyRoleFilter])

  // Open modal for Adding
  const handleAddClick = () => {
    setCurrentEditUser(null)
    setReplacingUser(null)
    setName('')
    setRole('PPK')
    setNip('')
    setEmail('')
    setPerangkatDaerah('Pemerintah Daerah Kabupaten Probolinggo')
    setDepartment('')
    setIdSatker('')
    setPassword('')
    setShowPassword(false)
    setIsActive(true)
    setInactiveReason('')
    setSearchSatker('')
    setShowForm(true)
  }

  // Open modal for Editing
  const handleEditClick = (user) => {
    setCurrentEditUser(user)
    setReplacingUser(null)
    setName(user.name)
    setRole(user.role)
    setNip(user.nip)
    setEmail(user.email || '')
    setPerangkatDaerah(user.perangkatDaerah || 'Pemerintah Daerah Kabupaten Probolinggo')
    setDepartment(user.department)
    setIdSatker(user.idSatker || '')
    setPassword('') // Leave blank for edit by default
    setShowPassword(false)
    setIsActive(user.isActive !== false)
    setInactiveReason(user.inactiveReason || '')
    setSearchSatker('')
    setShowForm(true)
  }

  // Open modal for Replacing an official (e.g., PPK/PP Pindah Tugas)
  const handleReplaceClick = (user) => {
    setCurrentEditUser(null)
    setReplacingUser(user)
    setName('')
    setRole(user.role)
    setNip('')
    setEmail('')
    setPerangkatDaerah(user.perangkatDaerah || 'Pemerintah Daerah Kabupaten Probolinggo')
    setDepartment(user.department)
    setIdSatker(user.idSatker || '')
    setPassword('')
    setShowPassword(false)
    setIsActive(true)
    setInactiveReason('Pindah Tugas / Mutasi')
    setNomorSk('')
    setTanggalSk('')
    setEffectiveFrom(new Date().toISOString().slice(0, 10))
    setHandoverYear(activeYear)
    setSearchSatker('')
    setShowForm(true)
  }

  // Handle Satker Datalist selection & autofill ID
  const handleSatkerChange = (val) => {
    setDepartment(val);
    const matched = PROBOLINGGO_SATKERS.find(s => s.name.toLowerCase() === val.trim().toLowerCase());
    if (matched) {
      setIdSatker(matched.idSatker);
    }
  };

  // Save (Add or Update) handler
  const handleSave = async (e) => {
    e.preventDefault()
    
    if (!name.trim() || !nip.trim() || !department.trim() || !idSatker.trim() || !perangkatDaerah.trim()) {
      alert('Semua data wajib diisi, termasuk ID Satker dan Perangkat Daerah!')
      return
    }

    const parsedSatkerIds = idSatker.split(',').map(s => s.trim()).filter(Boolean);
    if (parsedSatkerIds.length === 0 || parsedSatkerIds.some(id => !/^\d+$/.test(id))) {
      alert('ID Satker SIRUP harus berupa angka yang valid dari sirup.inaproc.id (contoh: 67081).')
      return
    }
    if (role.toUpperCase() === 'PPK' && parsedSatkerIds.length > 1) {
      alert('PPK hanya boleh memegang 1 OPD (1 ID Satker). Jika PPK pindah tugas, gunakan tombol Mutasi/Nonaktifkan.')
      return
    }

    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      alert('Format Email tidak valid! Contoh: nama@probolinggokab.go.id')
      return
    }

    if (!currentEditUser && !password.trim()) {
      alert('Password wajib diisi untuk pengguna baru!')
      return
    }

    try {
      if (replacingUser) {
        const res = await fetch('/api/official-history/handover', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            satker_id: idSatker.trim(),
            tahun_anggaran: Number(handoverYear) || activeYear,
            role,
            replaced_user_id: replacingUser.id,
            replaced_nama: replacingUser.name,
            nama: name.trim(),
            nip: nip.trim(),
            department: department.trim(),
            perangkat_daerah: perangkatDaerah.trim(),
            password: password.trim(),
            nomor_sk: nomorSk.trim(),
            tanggal_sk: tanggalSk.trim(),
            effective_from: effectiveFrom || new Date().toISOString().slice(0, 10),
            alasan: inactiveReason.trim() || 'Pindah Tugas / Mutasi',
            created_by: currentUser?.name || currentUser?.username || 'Admin',
            create_user: true,
          }),
        })
        if (!res.ok) {
          // Fallback to legacy separate calls if backend offline
          await updateUserRecord(replacingUser.id, {
            isActive: false,
            inactiveReason: inactiveReason.trim() || 'Pindah Tugas / Mutasi',
          })
          await createUserRecord({
            name: name.trim(),
            role,
            nip: nip.trim(),
            perangkatDaerah: perangkatDaerah.trim(),
            department: department.trim(),
            idSatker: idSatker.trim(),
            password: password.trim(),
            isActive: true,
            inactiveReason: '',
          })
        }
        await fetchUsers()
        await fetchOfficialHistory()
      } else if (currentEditUser) {
        // Update existing user
        const payload = {
          name, 
          role, 
          nip, 
          email: email.trim(),
          perangkatDaerah,
          department,
          idSatker,
          isActive,
          inactiveReason: isActive ? '' : (inactiveReason.trim() || 'Nonaktif'),
        }
        if (password.trim()) {
          payload.password = password.trim()
        }

        await updateUserRecord(currentEditUser.id, payload)
        await fetchUsers()
      } else {
        // Create new user
        const payload = {
          name,
          role,
          nip,
          email: email.trim(),
          perangkatDaerah,
          department,
          idSatker,
          password: password.trim(),
          isActive: true,
          inactiveReason: '',
        }
        await createUserRecord(payload)
        await fetchUsers()
      }
      setReplacingUser(null)
      setShowForm(false)
    } catch (err) {
      console.error(err)
      alert('Terjadi kesalahan saat menyimpan data pengguna')
    }
  }

  // Delete handler
  const handleDelete = async (id, userName) => {
    if (confirm(`Apakah Anda yakin ingin menghapus pengguna "${userName}"? (Catatan: Untuk pejabat yang pindah tugas, disarankan memakai tombol "Ganti" agar riwayat dokumen tetap terjaga.)`)) {
      try {
        await deleteUserRecord(id)
        await fetchUsers()
      } catch (err) {
        console.error(err)
      }
    }
  }

  return (
    <div className="animate-fade-in pb-12">
      <div className="flex items-center justify-between mb-8">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-bold text-white tracking-tight">User Management</h1>
            {isOfflineMode && (
              <span className="px-2.5 py-0.5 text-[11px] font-semibold rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Mode Lokal (Browser)
              </span>
            )}
          </div>
          <p className="text-slate-400 mt-1">Kelola hak akses pengguna (PPK, PP, KPA, Admin) serta serah terima jabatan jika PPK/PP pindah tugas.</p>
        </div>
        {!showForm && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
                activeTab === 'users'
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
              }`}
            >
              Daftar Pejabat ({users.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors ${
                activeTab === 'history'
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
              }`}
            >
              Riwayat Pergantian PPK/PP ({officialHistory.length})
            </button>
            <button onClick={handleAddClick} className="btn-primary text-sm flex items-center gap-2">
              <span>➕</span> Tambah Pengguna
            </button>
          </div>
        )}
      </div>

      {!showForm && activeTab === 'history' ? (
      <div className="glass-panel overflow-hidden animate-slide-up p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={historyYearFilter}
              onChange={(e) => setHistoryYearFilter(e.target.value)}
              className="glass-input text-xs w-36"
            >
              <option value="all" className="bg-slate-900">Semua Tahun</option>
              <option value={String(activeYear)} className="bg-slate-900">TA {activeYear}</option>
              <option value="2026" className="bg-slate-900">TA 2026</option>
              <option value="2027" className="bg-slate-900">TA 2027</option>
            </select>
            <select
              value={historyRoleFilter}
              onChange={(e) => setHistoryRoleFilter(e.target.value)}
              className="glass-input text-xs w-36"
            >
              <option value="ALL" className="bg-slate-900">Semua Peran</option>
              <option value="PPK" className="bg-slate-900">PPK</option>
              <option value="PP" className="bg-slate-900">PP</option>
              <option value="KPA" className="bg-slate-900">KPA</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => {
              const rows = officialHistory.map((h, i) => ({
                No: i + 1,
                'Tahun Anggaran': h.tahun_anggaran,
                'Satker ID': h.satker_id,
                Peran: h.role,
                'Nama Pejabat': h.nama,
                NIP: h.nip,
                'Nomor SK': h.nomor_sk || '-',
                'Tanggal SK': h.tanggal_sk || '-',
                'Mulai Menjabat': h.effective_from ? String(h.effective_from).slice(0, 10) : '-',
                'Berakhir': h.effective_to ? String(h.effective_to).slice(0, 10) : 'Masih Aktif',
                'Menggantikan': h.replaced_nama || '-',
                Alasan: h.alasan || '-',
              }))
              const ws = XLSX.utils.json_to_sheet(rows)
              const wb = XLSX.utils.book_new()
              XLSX.utils.book_append_sheet(wb, ws, 'Riwayat Pejabat')
              XLSX.writeFile(wb, `Audit_Riwayat_PPK_PP_${historyYearFilter}.xlsx`)
            }}
            className="px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-xs font-bold hover:bg-emerald-500/30"
          >
            Export Excel Audit
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-white/10 text-xs">
            <thead className="bg-white/5">
              <tr>
                <th className="px-4 py-3 text-left font-semibold text-slate-300 uppercase">TA / Peran</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-300 uppercase">Nama &amp; NIP</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-300 uppercase">SK Pengangkatan</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-300 uppercase">Masa Jabatan</th>
                <th className="px-4 py-3 text-left font-semibold text-slate-300 uppercase">Serah Terima / Alasan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {officialHistory.length === 0 ? (
                <tr>
                  <td colSpan="5" className="px-4 py-8 text-center text-slate-400">
                    Belum ada riwayat pergantian PPK/PP tercatat. Gunakan tombol "Ganti Pejabat" pada Daftar Pejabat untuk mencatat serah terima berserta Nomor SK.
                  </td>
                </tr>
              ) : (
                officialHistory.map((h) => (
                  <tr key={h.id} className="hover:bg-white/5">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-bold mr-1.5">TA {h.tahun_anggaran}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-700 text-slate-200 font-bold">{h.role}</span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-200">{h.nama}</div>
                      <div className="font-mono text-[11px] text-slate-400">NIP: {h.nip || '-'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-slate-200">{h.nomor_sk || '-'}</div>
                      <div className="text-[11px] text-slate-400">{h.tanggal_sk || ''}</div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="text-emerald-300">Mulai: {h.effective_from ? String(h.effective_from).slice(0, 10) : '-'}</div>
                      <div className={h.effective_to ? 'text-amber-300' : 'text-slate-400'}>
                        {h.effective_to ? `Selesai: ${String(h.effective_to).slice(0, 10)}` : 'Masih Menjabat'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {h.replaced_nama && <div className="text-slate-300">Menggantikan: <b>{h.replaced_nama}</b></div>}
                      <div className="text-[11px] text-slate-400">{h.alasan || '-'}</div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      ) : !showForm ? (
      <div className="glass-panel overflow-hidden animate-slide-up">
        <table className="min-w-full divide-y divide-white/10">
          <thead className="bg-white/5">
            <tr>
              <th className="px-6 py-4 text-left text-xs font-semibold text-slate-300 uppercase tracking-wider">Nama & NIP</th>
              <th className="px-6 py-4 text-left text-xs font-semibold text-slate-300 uppercase tracking-wider">Peran (Role)</th>
              <th className="px-6 py-4 text-left text-xs font-semibold text-slate-300 uppercase tracking-wider">Instansi/Dinas</th>
              <th className="px-6 py-4 text-left text-xs font-semibold text-slate-300 uppercase tracking-wider">Status</th>
              <th className="px-6 py-4 text-left text-xs font-semibold text-slate-300 uppercase tracking-wider">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {users.length === 0 ? (
              <tr>
                <td colSpan="5" className="px-6 py-12 text-center text-slate-400">
                  Tidak ada data pengguna ditemukan. Klik "+ Tambah Pengguna" untuk menambahkan.
                </td>
              </tr>
            ) : (
              users.map(user => {
                const active = user.isActive !== false;
                return (
                <tr key={user.id} className={`hover:bg-white/5 transition-colors ${!active ? 'opacity-60' : ''}`}>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="text-sm font-medium text-slate-200">{user.name}</div>
                    <div className="text-xs text-slate-400 font-mono">NIP: {user.nip}</div>
                    {user.email && <div className="text-[11px] text-sky-300 mt-0.5">{user.email}</div>}
                    {user.telegramId && (
                      <span className="inline-block mt-1 px-2 py-0.5 text-[10px] rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/30">
                        Telegram Terhubung
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className={`px-3 py-1 text-xs rounded-full border ${
                      user.role === 'PPK' ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30' :
                      user.role === 'PP' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' :
                      user.role === 'KPA' ? 'bg-purple-500/20 text-purple-300 border-purple-500/30' :
                      'bg-amber-500/20 text-amber-300 border-amber-500/30'
                    }`}>
                      {user.role}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm text-slate-400 max-w-xs truncate" title={user.department}>
                    {user.department}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {active ? (
                      <span className="px-2.5 py-1 text-xs rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        Aktif
                      </span>
                    ) : (
                      <div>
                        <span className="px-2.5 py-1 text-xs rounded-full bg-slate-500/20 text-slate-300 border border-slate-500/30">
                          Nonaktif
                        </span>
                        {user.inactiveReason && (
                          <div className="text-[10px] text-amber-300 mt-1">{user.inactiveReason}</div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold">
                    {active && (user.role === 'PPK' || user.role === 'PP') && (
                      <button
                        onClick={() => handleReplaceClick(user)}
                        className="text-amber-400 hover:text-amber-300 mr-4 transition-colors"
                        title="Nonaktifkan pejabat lama (Pindah Tugas) & daftarkan pengganti pada Satker yang sama"
                      >
                        Ganti
                      </button>
                    )}
                    <button 
                      onClick={() => handleEditClick(user)}
                      className="text-indigo-400 hover:text-indigo-300 mr-4 transition-colors"
                    >
                      Edit
                    </button>
                    <button 
                      onClick={() => handleDelete(user.id, user.name)}
                      className="text-rose-400 hover:text-rose-300 transition-colors"
                    >
                      Hapus
                    </button>
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      ) : (
        <div className="glass-panel p-8 w-full animate-slide-up border border-white/20 shadow-xl relative mt-4">
            <button 
              onClick={() => setShowForm(false)}
              className="absolute top-6 right-6 text-slate-400 hover:text-white transition-colors text-sm flex items-center gap-2 font-medium bg-white/5 px-3 py-1.5 rounded-lg hover:bg-white/10 border border-white/10"
            >
              <span>← Kembali ke Daftar</span>
            </button>
            
            <h2 className="text-2xl font-bold text-white mb-6">
              {replacingUser
                ? `🔄 Serah Terima / Ganti ${replacingUser.role}`
                : currentEditUser
                  ? '📝 Edit Data Pengguna'
                  : '👤 Tambah Pengguna Baru'}
            </h2>

            {replacingUser && (
              <div className="mb-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-sm text-amber-200 space-y-2">
                <div className="font-semibold">
                  Pejabat Lama: {replacingUser.name} (NIP: {replacingUser.nip})
                </div>
                <div className="text-xs text-amber-200/80">
                  Akun pejabat lama akan otomatis dinonaktifkan agar riwayat dokumen lama tetap terjaga, dan pejabat pengganti di bawah ini akan didaftarkan untuk Satker <strong>{replacingUser.department}</strong>.
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-semibold text-amber-300 uppercase tracking-wider mb-1">Alasan Nonaktif Pejabat Lama</label>
                    <input
                      type="text"
                      className="glass-input text-sm"
                      value={inactiveReason}
                      onChange={e => setInactiveReason(e.target.value)}
                      placeholder="Contoh: Pindah Tugas / Mutasi ke OPD Lain"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-amber-300 uppercase tracking-wider mb-1">Tahun Anggaran Penugasan</label>
                    <input
                      type="number"
                      className="glass-input text-sm"
                      value={handoverYear}
                      onChange={e => setHandoverYear(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-amber-300 uppercase tracking-wider mb-1">Nomor SK Pengangkatan</label>
                    <input
                      type="text"
                      className="glass-input text-sm"
                      value={nomorSk}
                      onChange={e => setNomorSk(e.target.value)}
                      placeholder="Contoh: 188.45/123/426.12/2026"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-amber-300 uppercase tracking-wider mb-1">Tanggal SK</label>
                      <input
                        type="date"
                        className="glass-input text-sm"
                        value={tanggalSk}
                        onChange={e => setTanggalSk(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-amber-300 uppercase tracking-wider mb-1">Berlaku Mulai</label>
                      <input
                        type="date"
                        className="glass-input text-sm"
                        value={effectiveFrom}
                        onChange={e => setEffectiveFrom(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}
            
            <form onSubmit={handleSave} className="space-y-6" autoComplete="off">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Nama Lengkap</label>
                <input 
                  type="text" 
                  className="glass-input" 
                  value={name} 
                  onChange={e => setName(e.target.value)} 
                  placeholder="Masukkan nama lengkap..."
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">NIP (Nomor Induk Pegawai)</label>
                <input 
                  type="text" 
                  className="glass-input font-mono" 
                  value={nip} 
                  onChange={e => setNip(e.target.value)} 
                  placeholder="Masukkan NIP pegawai..."
                  autoComplete="off"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Peran Sistem (Role)</label>
                <select 
                  className="glass-input" 
                  value={role} 
                  onChange={e => setRole(e.target.value)}
                >
                  <option value="PPK" className="bg-slate-900 text-slate-200">PPK (Pejabat Pembuat Komitmen)</option>
                  <option value="PP" className="bg-slate-900 text-slate-200">PP (Pejabat Pengadaan)</option>
                  <option value="KPA" className="bg-slate-900 text-slate-200">KPA (Kuasa Pengguna Anggaran)</option>
                  <option value="Admin" className="bg-slate-900 text-slate-200">Admin Sistem</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Perangkat Daerah (K/L/PD)</label>
                <input 
                  type="text"
                  className="glass-input font-semibold text-indigo-200 bg-indigo-900/20" 
                  value={perangkatDaerah} 
                  onChange={e => setPerangkatDaerah(e.target.value)} 
                  placeholder="Contoh: Pemerintah Daerah Kabupaten Probolinggo"
                  required
                />
              </div>

              {role === 'PP' ? (
                <div className="col-span-1 md:col-span-2">
                  <label className="block text-xs font-semibold text-amber-300 uppercase tracking-wider mb-2 flex items-center gap-2">
                    <span>🏢 Penugasan Multi-Satker (Khusus PP)</span>
                  </label>
                  <div className="text-[10px] text-slate-400 mb-3 font-medium italic">
                    Centang instansi mana saja yang akan ditangani oleh Pejabat Pengadaan ini. Anda juga bisa mencari menggunakan kotak pencarian di bawah.
                  </div>
                  
                  <div className="mb-3 relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                      <span className="text-slate-500">🔍</span>
                    </div>
                    <input 
                      type="text" 
                      className="glass-input pl-10 text-sm py-2" 
                      placeholder="Cari nama satker/instansi..." 
                      value={searchSatker}
                      onChange={e => setSearchSatker(e.target.value)}
                    />
                  </div>

                  <div className="glass-input p-0 max-h-64 overflow-y-auto overflow-x-hidden border border-white/10 custom-scrollbar">
                    {PROBOLINGGO_SATKERS.filter(s => s.name.toLowerCase().includes(searchSatker.toLowerCase())).map((s, idx) => {
                      const isChecked = department.split(',').map(d => d.trim()).includes(s.name)
                      return (
                        <label key={idx} className="flex items-start gap-3 p-3 hover:bg-white/5 cursor-pointer border-b border-white/5 last:border-0 transition-colors">
                          <input 
                            type="checkbox" 
                            className="mt-0.5 rounded border-slate-500 bg-slate-800 text-indigo-500 focus:ring-indigo-500 focus:ring-offset-slate-900"
                            checked={isChecked}
                            onChange={(e) => {
                              let currentNames = department.split(',').map(str => str.trim()).filter(Boolean)
                              let currentIds = idSatker.split(',').map(str => str.trim()).filter(Boolean)
                              
                              if (e.target.checked) {
                                if (!currentNames.includes(s.name)) {
                                  currentNames.push(s.name)
                                  currentIds.push(s.idSatker)
                                }
                              } else {
                                const index = currentNames.indexOf(s.name)
                                if (index > -1) {
                                  currentNames.splice(index, 1)
                                  currentIds.splice(index, 1)
                                }
                              }
                              setDepartment(currentNames.join(', '))
                              setIdSatker(currentIds.join(','))
                            }}
                          />
                          <div className="flex flex-col">
                            <span className={`text-sm font-medium ${isChecked ? 'text-indigo-300' : 'text-slate-300'}`}>{s.name}</span>
                            <span className="text-[10px] text-slate-500 font-mono">ID: {s.idSatker}</span>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Instansi / Satuan Kerja (Dinas)</label>
                    <input 
                      type="text"
                      list="satker-list"
                      className="glass-input" 
                      value={department} 
                      onChange={e => handleSatkerChange(e.target.value)} 
                      placeholder="Pilih atau cari Satuan Kerja (Contoh: Kecamatan Besuk)"
                      required
                    />
                    <datalist id="satker-list">
                      {PROBOLINGGO_SATKERS.map((s, idx) => (
                        <option key={idx} value={s.name} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-amber-300 uppercase tracking-wider mb-2 flex items-center gap-2">
                      <span>🎯 ID Satker SIRUP Asli</span>
                    </label>
                    <input 
                      type="text"
                      className="glass-input font-mono text-amber-200 bg-amber-900/20 border-amber-500/30" 
                      value={idSatker} 
                      onChange={e => setIdSatker(e.target.value)} 
                      placeholder="Masukkan ID angka dari SIRUP (Contoh: 308386)"
                      autoComplete="off"
                      required
                    />
                    <div className="text-[10px] text-slate-400 mt-1.5 font-medium italic">
                      *Sistem akan menggunakan ID ini untuk menarik data paket dari portal SIRUP secara langsung.
                    </div>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">Email Resmi (untuk OTP Bot Telegram)</label>
                <input
                  type="email"
                  className="glass-input"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="Contoh: pejabat@probolinggokab.go.id"
                />
              </div>

              {currentEditUser?.telegramId && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-sky-500/10 border border-sky-500/30">
                  <div className="text-xs text-sky-200">
                    Telegram ID terhubung: <span className="font-mono font-semibold">{currentEditUser.telegramId}</span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm('Putuskan ikatan Telegram dan reset PIN Bot untuk user ini?')) return;
                      await updateUserRecord(currentEditUser.id, { telegramId: '', resetBotPin: true });
                      setCurrentEditUser(prev => prev ? { ...prev, telegramId: '' } : prev);
                      await fetchUsers();
                    }}
                    className="px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/30 hover:bg-rose-500/30"
                  >
                    Putuskan & Reset PIN
                  </button>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2">
                  {currentEditUser ? '🔒 Reset / Ubah Password' : '🔒 Password Akses'}
                </label>
                <div className="relative">
                  <input 
                    type={showPassword ? "text" : "password"} 
                    className="glass-input pr-10" 
                    value={password} 
                    onChange={e => setPassword(e.target.value)} 
                    placeholder={currentEditUser ? 'Kosongkan jika tidak ingin mengubah password' : 'Masukkan password akses...'}
                    autoComplete="new-password"
                    required={!currentEditUser}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors flex items-center justify-center"
                  >
                    {showPassword ? (
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                      </svg>
                    ) : (
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
                {currentEditUser && (
                  <div className="text-[10px] text-slate-400 mt-1.5 font-medium italic">
                    *Biarkan kolom password kosong jika tidak ingin melakukan reset password.
                  </div>
                )}
              </div>

              {currentEditUser && !replacingUser && (
                <div className="p-4 rounded-xl bg-white/5 border border-white/10 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider">Status Kepegawaian</label>
                      <div className="text-[11px] text-slate-400">Nonaktifkan jika pejabat sudah pindah tugas/mutasi agar tidak terpilih pada dokumen baru.</div>
                    </div>
                    <select
                      className="glass-input w-44 text-sm"
                      value={isActive ? 'active' : 'inactive'}
                      onChange={e => setIsActive(e.target.value === 'active')}
                    >
                      <option value="active" className="bg-slate-900 text-emerald-300">Aktif</option>
                      <option value="inactive" className="bg-slate-900 text-amber-300">Nonaktif / Pindah</option>
                    </select>
                  </div>
                  {!isActive && (
                    <div>
                      <label className="block text-[11px] font-semibold text-amber-300 uppercase tracking-wider mb-1">Keterangan Nonaktif</label>
                      <input
                        type="text"
                        className="glass-input text-sm"
                        value={inactiveReason}
                        onChange={e => setInactiveReason(e.target.value)}
                        placeholder="Contoh: Pindah Tugas / Mutasi"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-4 pt-6 border-t border-white/10 mt-8">
                <button 
                  type="button" 
                  onClick={() => { setShowForm(false); setReplacingUser(null); }}
                  className="btn-secondary px-6 py-2.5"
                >
                  Batal
                </button>
                <button 
                  type="submit" 
                  className="btn-primary px-8 py-2.5"
                >
                  {replacingUser ? 'Nonaktifkan Lama & Simpan Pengganti' : currentEditUser ? 'Simpan Perubahan' : 'Tambah Pengguna'}
                </button>
              </div>
            </form>
        </div>
      )}
    </div>
  )
}
