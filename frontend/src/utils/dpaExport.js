import * as XLSX from 'xlsx';
import html2pdf from 'html2pdf.js';
import {
  formatSumberDana,
  computePermendagriTotals,
  getProgramTotal,
  getKegiatanTotal,
  getSubKegiatanTotal,
} from './permendagriLookup';

const fmtRp = (val) => `Rp ${(Number(val) || 0).toLocaleString('id-ID')}`;

const BULAN_SHORT = [
  ['januari', 'Jan'], ['februari', 'Feb'], ['maret', 'Mar'], ['april', 'Apr'],
  ['mei', 'Mei'], ['juni', 'Jun'], ['juli', 'Jul'], ['agustus', 'Agu'],
  ['september', 'Sep'], ['oktober', 'Okt'], ['november', 'Nov'], ['desember', 'Des'],
];

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseKoefisien(r) {
  if (Number(r?.koefisien) > 0) return Number(r.koefisien);
  if (Number(r?.volume) > 0) return Number(r.volume);
  const qtyMatch = String(r?.koefisien_teks || '').match(/[\d.,]+/);
  return qtyMatch ? parseFloat(qtyMatch[0].replace(/\./g, '').replace(',', '.')) || 1 : 1;
}

/**
 * Flatten Permendagri 77/2020 hierarchy or fallback dpaAccounts into uniform rows.
 */
function buildDpaExportRows(permendagriDpa, dpaAccounts = []) {
  const rows = [];

  if (permendagriDpa && Array.isArray(permendagriDpa.program) && permendagriDpa.program.length > 0) {
    for (const prog of permendagriDpa.program) {
      const progLabel = `${prog.kode || ''} - ${prog.nama || ''}`.replace(/^\s*-\s*|\s*-\s*$/g, '').trim();
      for (const keg of prog.kegiatan || []) {
        const kegLabel = `${keg.kode || ''} - ${keg.nama || ''}`.replace(/^\s*-\s*|\s*-\s*$/g, '').trim();
        for (const sub of keg.sub_kegiatan || []) {
          const subLabel = `${sub.kode || ''} - ${sub.nama || ''}`.replace(/^\s*-\s*|\s*-\s*$/g, '').trim();
          for (const rek of sub.rekening || []) {
            const kodeRek = rek.kode || '';
            const uraianRek = rek.uraian || '';
            const paguRek = Number(rek.jumlah) || 0;
            let hasDetail = false;

            for (const pkt of rek.paket || []) {
              const sumberDana = formatSumberDana(sub, pkt) || '-';
              for (const komp of pkt.komponen || []) {
                for (const r of komp.rincian || []) {
                  hasDetail = true;
                  const vol = parseKoefisien(r);
                  const hargaSatuan = Number(r.harga) || 0;
                  const ppn = Number(r.ppn_persen) || 0;
                  const jumlah = Number(r.jumlah) || Math.round(vol * hargaSatuan * (1 + ppn / 100));
                  const uraianItem = [r.uraian || komp.nama || '-', r.spesifikasi ? `(${r.spesifikasi})` : '']
                    .filter(Boolean)
                    .join(' ');
                  rows.push({
                    program: progLabel,
                    kegiatan: kegLabel,
                    subKegiatan: subLabel,
                    sumberDana,
                    kodeRekening: kodeRek,
                    uraianRekening: uraianRek,
                    paket: pkt.nama || '-',
                    komponen: komp.nama || '-',
                    uraianItem,
                    koefisienTeks: r.koefisien_teks || String(vol),
                    volume: vol,
                    satuan: r.satuan || '-',
                    hargaSatuan,
                    ppn,
                    jumlah,
                  });
                }
              }
            }

            if (!hasDetail) {
              rows.push({
                program: progLabel,
                kegiatan: kegLabel,
                subKegiatan: subLabel,
                sumberDana: formatSumberDana(sub) || '-',
                kodeRekening: kodeRek,
                uraianRekening: uraianRek,
                paket: '-',
                komponen: '-',
                uraianItem: '(Rekening tanpa rincian item)',
                koefisienTeks: '1',
                volume: 1,
                satuan: 'Paket',
                hargaSatuan: paguRek,
                ppn: 0,
                jumlah: paguRek,
              });
            }
          }
        }
      }
    }
    return rows;
  }

  for (const acc of dpaAccounts || []) {
    const items = Array.isArray(acc.items) ? acc.items : [];
    if (items.length > 0) {
      for (const it of items) {
        const vol = Number(it.volume) || 1;
        const hargaSatuan = Number(it.harga_satuan) || 0;
        const jumlah = Number(it.harga_total) || (vol * hargaSatuan);
        rows.push({
          program: '-',
          kegiatan: '-',
          subKegiatan: '-',
          sumberDana: '-',
          kodeRekening: acc.kode_rekening || '',
          uraianRekening: acc.uraian_rekening || '',
          paket: '-',
          komponen: '-',
          uraianItem: it.nama_barang || '-',
          koefisienTeks: String(vol),
          volume: vol,
          satuan: it.satuan || '-',
          hargaSatuan,
          ppn: 0,
          jumlah,
        });
      }
    } else {
      const pagu = Number(acc.pagu_dpa) || 0;
      rows.push({
        program: '-',
        kegiatan: '-',
        subKegiatan: '-',
        sumberDana: '-',
        kodeRekening: acc.kode_rekening || '',
        uraianRekening: acc.uraian_rekening || '',
        paket: '-',
        komponen: '-',
        uraianItem: '(Belum ada rincian item)',
        koefisienTeks: '1',
        volume: 1,
        satuan: 'Paket',
        hargaSatuan: pagu,
        ppn: 0,
        jumlah: pagu,
      });
    }
  }

  return rows;
}

function applyNumericFormat(ws, startRow, endRow, cols) {
  for (let r = startRow; r <= endRow; r++) {
    for (const c of cols) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (ws[ref] && typeof ws[ref].v === 'number') {
        ws[ref].z = '#,##0';
      }
    }
  }
}

export function exportDpaToExcel({ permendagriDpa, dpaAccounts = [], satkerName = 'Satker', tahun = new Date().getFullYear() }) {
  const rows = buildDpaExportRows(permendagriDpa, dpaAccounts);
  if (rows.length === 0) {
    throw new Error('Tidak ada data DPA untuk diekspor.');
  }

  const hasPerm = Boolean(permendagriDpa?.program?.length);
  const permTotals = hasPerm ? computePermendagriTotals(permendagriDpa) : null;
  const totalPagu = permTotals?.totalPagu
    || rows.reduce((s, r) => s + (Number(r.jumlah) || 0), 0)
    || (dpaAccounts || []).reduce((s, a) => s + (Number(a.pagu_dpa) || 0), 0);

  const wb = XLSX.utils.book_new();

  // Sheet 1: Rekapitulasi Program, Kegiatan, Sub Kegiatan, Sumber Dana (tanpa Indikator/Output)
  if (hasPerm) {
    const rekapRows = [];
    let no = 1;
    for (const prog of permendagriDpa.program) {
      const progLabel = `${prog.kode || ''} - ${prog.nama || ''}`.trim();
      for (const keg of prog.kegiatan || []) {
        const kegLabel = `${keg.kode || ''} - ${keg.nama || ''}`.trim();
        for (const sub of keg.sub_kegiatan || []) {
          const subLabel = `${sub.kode || ''} - ${sub.nama || ''}`.trim();
          const sumberDana = formatSumberDana(sub) || '-';
          const paguSub = getSubKegiatanTotal(sub);
          rekapRows.push([
            no++,
            progLabel,
            kegLabel,
            subLabel,
            sumberDana,
            (sub.rekening || []).length,
            paguSub,
          ]);
        }
      }
    }

    const rekapAoA = [
      ['REKAPITULASI DOKUMEN PELAKSANAAN ANGGARAN (DPA-SKPD)'],
      [`Satuan Kerja: ${satkerName}`, '', `Tahun Anggaran: ${tahun}`, '', `Total Pagu DPA: ${fmtRp(totalPagu)}`],
      [],
      ['No', 'Program', 'Kegiatan', 'Sub Kegiatan', 'Sumber Dana', 'Jml Rekening', 'Jumlah Anggaran (Rp)'],
      ...rekapRows,
      ['', '', '', '', 'TOTAL ANGGARAN DPA', permTotals.totalRekening, totalPagu],
    ];
    const wsRekap = XLSX.utils.aoa_to_sheet(rekapAoA);
    wsRekap['!cols'] = [
      { wch: 5 },
      { wch: 36 },
      { wch: 36 },
      { wch: 40 },
      { wch: 34 },
      { wch: 13 },
      { wch: 22 },
    ];
    applyNumericFormat(wsRekap, 4, 4 + rekapRows.length, [5, 6]);
    XLSX.utils.book_append_sheet(wb, wsRekap, 'Rekap DPA');
  }

  // Sheet 2: Rincian Belanja DPA
  const detailAoA = [
    ['RINCIAN BELANJA DOKUMEN PELAKSANAAN ANGGARAN (DPA-SKPD)'],
    [`Satuan Kerja: ${satkerName}`, '', `Tahun Anggaran: ${tahun}`, '', `Total Pagu DPA: ${fmtRp(totalPagu)}`],
    [],
    [
      'No',
      'Program',
      'Kegiatan',
      'Sub Kegiatan',
      'Sumber Dana',
      'Kode Rekening',
      'Uraian Rekening',
      'Paket',
      'Komponen',
      'Uraian Item / Spesifikasi',
      'Koefisien',
      'Satuan',
      'Harga Satuan (Rp)',
      'PPN (%)',
      'Jumlah (Rp)',
    ],
    ...rows.map((r, idx) => [
      idx + 1,
      r.program,
      r.kegiatan,
      r.subKegiatan,
      r.sumberDana,
      r.kodeRekening,
      r.uraianRekening,
      r.paket,
      r.komponen,
      r.uraianItem,
      r.volume,
      r.satuan,
      r.hargaSatuan,
      r.ppn,
      r.jumlah,
    ]),
    ['', '', '', '', '', '', '', '', '', 'TOTAL BELANJA', '', '', '', '', totalPagu],
  ];

  const wsDetail = XLSX.utils.aoa_to_sheet(detailAoA);
  wsDetail['!cols'] = [
    { wch: 5 },
    { wch: 30 },
    { wch: 30 },
    { wch: 32 },
    { wch: 28 },
    { wch: 22 },
    { wch: 34 },
    { wch: 26 },
    { wch: 24 },
    { wch: 34 },
    { wch: 12 },
    { wch: 12 },
    { wch: 18 },
    { wch: 9 },
    { wch: 20 },
  ];
  applyNumericFormat(wsDetail, 4, 4 + rows.length, [12, 13, 14]);
  for (let r = 4; r <= 4 + rows.length; r++) {
    const ref = XLSX.utils.encode_cell({ r, c: 10 });
    if (wsDetail[ref] && typeof wsDetail[ref].v === 'number') {
      wsDetail[ref].z = Number.isInteger(wsDetail[ref].v) ? '#,##0' : '#,##0.##';
    }
  }
  XLSX.utils.book_append_sheet(wb, wsDetail, 'Rincian Belanja');

  const safeSatker = String(satkerName || 'Satker').replace(/[^a-zA-Z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `Master_DPA_${safeSatker}_${tahun}.xlsx`);
}

function renderPermendagriPdfHtml(permendagriDpa, satkerName, tahun, totalPagu) {
  const rekapRowsHtml = [];
  const formSectionsHtml = [];
  let rekapNo = 1;

  for (const prog of permendagriDpa.program || []) {
    const progLabel = `${prog.kode || ''} - ${prog.nama || ''}`.trim();
    const progTotal = getProgramTotal(prog);

    for (const keg of prog.kegiatan || []) {
      const kegLabel = `${keg.kode || ''} - ${keg.nama || ''}`.trim();
      const kegTotal = getKegiatanTotal(keg);

      for (const sub of keg.sub_kegiatan || []) {
        const subLabel = `${sub.kode || ''} - ${sub.nama || ''}`.trim();
        const subTotal = getSubKegiatanTotal(sub);
        const sumberDana = formatSumberDana(sub) || '-';

        rekapRowsHtml.push(`
          <tr>
            <td style="border:1px solid #94a3b8;padding:4px 6px;text-align:center;">${rekapNo++}</td>
            <td style="border:1px solid #94a3b8;padding:4px 6px;">${escHtml(progLabel)}</td>
            <td style="border:1px solid #94a3b8;padding:4px 6px;">${escHtml(kegLabel)}</td>
            <td style="border:1px solid #94a3b8;padding:4px 6px;font-weight:600;">${escHtml(subLabel)}</td>
            <td style="border:1px solid #94a3b8;padding:4px 6px;">${escHtml(sumberDana)}</td>
            <td style="border:1px solid #94a3b8;padding:4px 6px;text-align:right;font-family:monospace;font-weight:700;white-space:nowrap;">${fmtRp(subTotal)}</td>
          </tr>
        `);

        const rekRowsHtml = [];
        for (const rek of sub.rekening || []) {
          rekRowsHtml.push(`
            <tr style="background:#f8fafc;">
              <td style="border:1px solid #94a3b8;padding:4px 6px;font-family:monospace;font-weight:700;white-space:nowrap;">${escHtml(rek.kode)}</td>
              <td colspan="4" style="border:1px solid #94a3b8;padding:4px 6px;font-weight:700;">${escHtml(rek.uraian)}</td>
              <td style="border:1px solid #94a3b8;padding:4px 6px;text-align:right;font-family:monospace;font-weight:700;white-space:nowrap;">${fmtRp(rek.jumlah)}</td>
            </tr>
          `);

          for (const pkt of rek.paket || []) {
            const pktSumber = formatSumberDana(sub, pkt);
            rekRowsHtml.push(`
              <tr style="background:#ffffff;">
                <td style="border:1px solid #cbd5e1;padding:3px 6px;"></td>
                <td colspan="4" style="border:1px solid #cbd5e1;padding:3px 6px;font-weight:600;color:#1e293b;">
                  [ # ] ${escHtml(pkt.nama || 'Paket Belanja')}
                  ${pktSumber ? `<span style="font-weight:400;color:#475569;"> — Sumber Dana: ${escHtml(pktSumber)}</span>` : ''}
                </td>
                <td style="border:1px solid #cbd5e1;padding:3px 6px;text-align:right;font-family:monospace;font-weight:600;white-space:nowrap;">${fmtRp(pkt.jumlah)}</td>
              </tr>
            `);

            for (const komp of pkt.komponen || []) {
              rekRowsHtml.push(`
                <tr>
                  <td style="border:1px solid #cbd5e1;padding:3px 6px;"></td>
                  <td colspan="4" style="border:1px solid #cbd5e1;padding:3px 6px 3px 16px;color:#334155;font-style:italic;">
                    [ - ] ${escHtml(komp.nama || '-')}
                  </td>
                  <td style="border:1px solid #cbd5e1;padding:3px 6px;text-align:right;font-family:monospace;white-space:nowrap;">${fmtRp(komp.jumlah)}</td>
                </tr>
              `);

              for (const r of komp.rincian || []) {
                const specs = r.spesifikasi ? `<div style="font-size:8px;color:#64748b;">Spesifikasi: ${escHtml(r.spesifikasi)}</div>` : '';
                rekRowsHtml.push(`
                  <tr>
                    <td style="border:1px solid #e2e8f0;padding:3px 6px;"></td>
                    <td style="border:1px solid #e2e8f0;padding:3px 6px 3px 24px;">${escHtml(r.uraian || '-')}${specs}</td>
                    <td style="border:1px solid #e2e8f0;padding:3px 6px;text-align:center;white-space:nowrap;">${escHtml(r.koefisien_teks || r.koefisien || '-')}</td>
                    <td style="border:1px solid #e2e8f0;padding:3px 6px;text-align:center;white-space:nowrap;">${escHtml(r.satuan || '-')}</td>
                    <td style="border:1px solid #e2e8f0;padding:3px 6px;text-align:right;font-family:monospace;white-space:nowrap;">${fmtRp(r.harga)}${r.ppn_persen ? ` (+${r.ppn_persen}%)` : ''}</td>
                    <td style="border:1px solid #e2e8f0;padding:3px 6px;text-align:right;font-family:monospace;white-space:nowrap;">${fmtRp(r.jumlah)}</td>
                  </tr>
                `);
              }
            }
          }
        }

        const rakMonthly = sub.rencana_realisasi_bulanan;
        const rakGridHtml = rakMonthly ? `
          <div style="margin-top:6px;border:1px solid #cbd5e1;border-radius:4px;padding:5px 8px;background:#f8fafc;">
            <div style="font-size:8.5px;font-weight:700;color:#334155;margin-bottom:3px;">Rencana Realisasi Belanja per Bulan</div>
            <table style="width:100%;border-collapse:collapse;font-size:8px;">
              <tr>${BULAN_SHORT.map(([, lbl]) => `<th style="border:1px solid #cbd5e1;padding:2px;background:#e2e8f0;">${lbl}</th>`).join('')}</tr>
              <tr>${BULAN_SHORT.map(([k]) => `<td style="border:1px solid #cbd5e1;padding:2px;text-align:right;font-family:monospace;">${Number(rakMonthly[k] || 0).toLocaleString('id-ID')}</td>`).join('')}</tr>
            </table>
          </div>
        ` : '';

        formSectionsHtml.push(`
          <div style="margin-top:16px;page-break-inside:avoid;">
            <div style="border:1px solid #475569;background:#f1f5f9;padding:7px 10px;font-size:9.5px;line-height:1.45;">
              <div style="font-size:10.5px;font-weight:700;text-align:center;text-transform:uppercase;border-bottom:1px solid #94a3b8;padding-bottom:4px;margin-bottom:5px;">
                Formulir DPA Rincian Belanja SKPD — Tahun Anggaran ${escHtml(tahun)}
              </div>
              <table style="width:100%;border-collapse:collapse;font-size:9px;">
                <tr><td style="width:130px;font-weight:700;">Program</td><td>: ${escHtml(progLabel)} <span style="color:#475569;">(Pagu Program: ${fmtRp(progTotal)})</span></td></tr>
                <tr><td style="font-weight:700;">Kegiatan</td><td>: ${escHtml(kegLabel)} <span style="color:#475569;">(Pagu Kegiatan: ${fmtRp(kegTotal)})</span></td></tr>
                <tr><td style="font-weight:700;">Sub Kegiatan</td><td>: <strong>${escHtml(subLabel)}</strong></td></tr>
                <tr><td style="font-weight:700;">Sumber Dana</td><td>: ${escHtml(sumberDana)}</td></tr>
                ${sub.lokasi ? `<tr><td style="font-weight:700;">Lokasi</td><td>: ${escHtml(sub.lokasi)}</td></tr>` : ''}
                <tr><td style="font-weight:700;">Jumlah Anggaran</td><td>: <strong>${fmtRp(subTotal)}</strong></td></tr>
              </table>
            </div>
            <table style="width:100%;border-collapse:collapse;font-size:8.8px;margin-top:4px;">
              <thead>
                <tr style="background:#e2e8f0;">
                  <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:left;width:125px;">Kode Rekening</th>
                  <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:left;">Uraian / Paket / Komponen / Rincian</th>
                  <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:center;width:90px;">Koefisien</th>
                  <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:center;width:65px;">Satuan</th>
                  <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:right;width:95px;">Harga</th>
                  <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:right;width:105px;">Jumlah</th>
                </tr>
              </thead>
              <tbody>
                ${rekRowsHtml.join('')}
                <tr style="background:#f1f5f9;font-weight:700;">
                  <td colspan="5" style="border:1px solid #94a3b8;padding:5px 6px;text-align:right;">Jumlah Anggaran Sub Kegiatan</td>
                  <td style="border:1px solid #94a3b8;padding:5px 6px;text-align:right;font-family:monospace;white-space:nowrap;">${fmtRp(subTotal)}</td>
                </tr>
              </tbody>
            </table>
            ${rakGridHtml}
          </div>
        `);
      }
    }
  }

  return `
    <div style="margin-bottom:10px;border-bottom:2px solid #1e293b;padding-bottom:8px;">
      <div style="font-size:13px;font-weight:700;text-transform:uppercase;text-align:center;">
        Dokumen Pelaksanaan Anggaran Satuan Kerja Perangkat Daerah (DPA-SKPD)
      </div>
      <div style="font-size:10px;color:#334155;margin-top:4px;text-align:center;">
        Satuan Kerja: <strong>${escHtml(satkerName)}</strong> &nbsp;|&nbsp;
        Tahun Anggaran: <strong>${escHtml(tahun)}</strong> &nbsp;|&nbsp;
        Total Pagu DPA: <strong>${fmtRp(totalPagu)}</strong>
      </div>
    </div>

    <div style="margin-bottom:12px;">
      <div style="font-size:10px;font-weight:700;margin-bottom:4px;text-transform:uppercase;">
        Rekapitulasi Belanja Berdasarkan Program, Kegiatan, Sub Kegiatan &amp; Sumber Dana
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:8.8px;">
        <thead>
          <tr style="background:#e2e8f0;">
            <th style="border:1px solid #94a3b8;padding:4px 6px;width:28px;">No</th>
            <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:left;">Program</th>
            <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:left;">Kegiatan</th>
            <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:left;">Sub Kegiatan</th>
            <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:left;">Sumber Dana</th>
            <th style="border:1px solid #94a3b8;padding:4px 6px;text-align:right;width:110px;">Jumlah</th>
          </tr>
        </thead>
        <tbody>
          ${rekapRowsHtml.join('')}
          <tr style="background:#f1f5f9;font-weight:700;">
            <td colspan="5" style="border:1px solid #94a3b8;padding:5px 6px;text-align:right;">TOTAL ANGGARAN DPA-SKPD</td>
            <td style="border:1px solid #94a3b8;padding:5px 6px;text-align:right;font-family:monospace;white-space:nowrap;">${fmtRp(totalPagu)}</td>
          </tr>
        </tbody>
      </table>
    </div>

    ${formSectionsHtml.join('')}
  `;
}

export async function exportDpaToPdf({ permendagriDpa, dpaAccounts = [], satkerName = 'Satker', tahun = new Date().getFullYear() }) {
  const rows = buildDpaExportRows(permendagriDpa, dpaAccounts);
  if (rows.length === 0) {
    throw new Error('Tidak ada data DPA untuk dicetak ke PDF.');
  }

  const hasPerm = Boolean(permendagriDpa?.program?.length);
  const permTotal = hasPerm ? computePermendagriTotals(permendagriDpa).totalPagu : 0;
  const totalPagu = permTotal || rows.reduce((s, r) => s + (Number(r.jumlah) || 0), 0)
    || (dpaAccounts || []).reduce((s, a) => s + (Number(a.pagu_dpa) || 0), 0);

  const container = document.createElement('div');
  container.style.padding = '12px';
  container.style.fontFamily = 'Arial, Helvetica, sans-serif';
  container.style.color = '#0f172a';
  container.style.background = '#ffffff';

  if (hasPerm) {
    container.innerHTML = renderPermendagriPdfHtml(permendagriDpa, satkerName, tahun, totalPagu);
  } else {
    const bodyRowsHtml = rows.map((r, idx) => `
      <tr>
        <td style="border:1px solid #cbd5e1;padding:4px 6px;text-align:center;">${idx + 1}</td>
        <td style="border:1px solid #cbd5e1;padding:4px 6px;font-family:monospace;white-space:nowrap;">${escHtml(r.kodeRekening)}</td>
        <td style="border:1px solid #cbd5e1;padding:4px 6px;">${escHtml(r.uraianRekening)}</td>
        <td style="border:1px solid #cbd5e1;padding:4px 6px;">${escHtml(r.uraianItem)}</td>
        <td style="border:1px solid #cbd5e1;padding:4px 6px;text-align:right;white-space:nowrap;">${r.volume} ${escHtml(r.satuan)}</td>
        <td style="border:1px solid #cbd5e1;padding:4px 6px;text-align:right;font-family:monospace;white-space:nowrap;">${fmtRp(r.hargaSatuan)}</td>
        <td style="border:1px solid #cbd5e1;padding:4px 6px;text-align:right;font-family:monospace;font-weight:bold;white-space:nowrap;">${fmtRp(r.jumlah)}</td>
      </tr>
    `).join('');

    container.innerHTML = `
      <div style="margin-bottom:12px;border-bottom:2px solid #1e293b;padding-bottom:8px;">
        <div style="font-size:14px;font-weight:700;text-transform:uppercase;">Dokumen Pelaksanaan Anggaran (Master DPA-SKPD)</div>
        <div style="font-size:11px;color:#334155;margin-top:4px;">
          Satuan Kerja: <strong>${escHtml(satkerName)}</strong> &nbsp;|&nbsp;
          Tahun Anggaran: <strong>${escHtml(tahun)}</strong> &nbsp;|&nbsp;
          Total Pagu DPA: <strong>${fmtRp(totalPagu)}</strong>
        </div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:9.5px;">
        <thead>
          <tr style="background:#f1f5f9;">
            <th style="border:1px solid #cbd5e1;padding:5px;width:28px;">No</th>
            <th style="border:1px solid #cbd5e1;padding:5px;text-align:left;">Kode Rekening</th>
            <th style="border:1px solid #cbd5e1;padding:5px;text-align:left;">Uraian Rekening</th>
            <th style="border:1px solid #cbd5e1;padding:5px;text-align:left;">Uraian Item / Spesifikasi</th>
            <th style="border:1px solid #cbd5e1;padding:5px;text-align:right;">Volume</th>
            <th style="border:1px solid #cbd5e1;padding:5px;text-align:right;">Harga Satuan</th>
            <th style="border:1px solid #cbd5e1;padding:5px;text-align:right;">Jumlah</th>
          </tr>
        </thead>
        <tbody>
          ${bodyRowsHtml}
          <tr style="background:#f1f5f9;font-weight:700;">
            <td colspan="6" style="border:1px solid #cbd5e1;padding:5px;text-align:right;">TOTAL ANGGARAN DPA</td>
            <td style="border:1px solid #cbd5e1;padding:5px;text-align:right;font-family:monospace;">${fmtRp(totalPagu)}</td>
          </tr>
        </tbody>
      </table>
    `;
  }

  const safeSatker = String(satkerName || 'Satker').replace(/[^a-zA-Z0-9_-]+/g, '_');
  await html2pdf()
    .set({
      margin: 8,
      filename: `Master_DPA_${safeSatker}_${tahun}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' },
    })
    .from(container)
    .save();
}
