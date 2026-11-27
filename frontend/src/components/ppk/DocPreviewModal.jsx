import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Settings, Printer, FileDown } from 'lucide-react';
import { usePPK } from './PPKContext';
import { DEFAULT_TEMPLATES } from '../../utils/defaultTemplates';
import BahpDocument from '../pp/BahpDocument';
import { SpkMaintenanceDocument, SkpMaintenanceDocument } from './MaintenanceContracts';
import {
  MAINTENANCE_TYPES,
  getMaintenanceConfig,
  formatRupiahIndo,
  formatSatuanClean,
  formatTitleCase
} from '../../config/maintenanceConfig';
import { loadUsers, getCachedUsers, resolveActiveOfficial } from '../../utils/userStore';


const getDynamicProductLink = (vendorName, keyword) => {
  if (!vendorName) return '';
  const cleanVendor = vendorName.trim();
  
  if (cleanVendor.includes('katalog.inaproc.id/')) {
    try {
      const fullUrl = cleanVendor.startsWith('http') ? cleanVendor : 'https://' + cleanVendor;
      const urlObj = new URL(fullUrl);
      const pathSegments = urlObj.pathname.split('/').filter(Boolean);
      // Jika memiliki 2 segmen atau lebih (contoh: /musaropa/gulaku-gula) dan bukan /search, kembalikan URL produk langsung!
      if (pathSegments.length >= 2 && !urlObj.pathname.startsWith('/search') && !urlObj.search.includes('catalogueSearch')) {
        return fullUrl;
      }
      const vendorSlug = pathSegments[0] ? pathSegments[0].toLowerCase() : '';
      const q = keyword || '';
      return `https://katalog.inaproc.id/${vendorSlug}?catalogueSearch=${encodeURIComponent(q)}`;
    } catch (e) {
      // ignore
    }
  }
  
  let vendorSlug = '';
  if (/^[a-z0-9][a-z0-9-]*[a-z0-9]$/i.test(cleanVendor) && cleanVendor.includes('-')) {
    vendorSlug = cleanVendor.toLowerCase();
  } else {
    vendorSlug = cleanVendor.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  }
  
  const q = keyword || '';
  return `https://katalog.inaproc.id/${vendorSlug}?catalogueSearch=${encodeURIComponent(q)}`;
};

const parseSmartColons = (text) => {
  if (!text) return text;
  const lines = text.split('\n');
  let output = [];
  let inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.match(/^([A-Za-z0-9/ ()\-_.,]+?)\s*:\s*(.*)$/);
    if (match && !line.includes('<') && match[1].length < 45) {
      if (!inTable) {
        inTable = true;
        output.push('<table style="width: 100%; border: none; margin-top: 4px; margin-bottom: 4px; border-collapse: collapse;"><tbody>');
      }
      output[output.length - 1] += `<tr><td style="width: 1%; white-space: nowrap; padding-right: 15px; vertical-align: top; border: none; padding-top: 2px;">${match[1]}</td><td style="width: 1%; padding-right: 8px; vertical-align: top; border: none; padding-top: 2px;">:</td><td style="vertical-align: top; border: none; padding-top: 2px;">${match[2]}</td></tr>`;
    } else {
      if (inTable) {
        if (line.trim() === '' || line.includes('<') || line.includes('>')) {
          inTable = false;
          output[output.length - 1] += '</tbody></table>';
          output.push(line);
        } else {
          output[output.length - 1] = output[output.length - 1].replace(/<\/td><\/tr>$/, `<br/>${line}</td></tr>`);
        }
      } else {
        output.push(line);
      }
    }
  }
  if (inTable) output[output.length - 1] += '</tbody></table>';
  return output.join('\n');
}

function terbilangHelper(angka) {
  const n = Math.floor(Math.abs(Number(angka) || 0));
  if (n === 0) return "";
  const bil = ["", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh", "Sebelas"];
  if (n < 12) return bil[n];
  if (n < 20) return (terbilangHelper(n - 10) + " Belas").trim();
  if (n < 100) {
    const puluh = bil[Math.floor(n / 10)] + " Puluh";
    const sisa = terbilangHelper(n % 10);
    return (puluh + " " + sisa).trim();
  }
  if (n < 200) {
    return ("Seratus " + terbilangHelper(n - 100)).trim();
  }
  if (n < 1000) {
    const ratus = terbilangHelper(Math.floor(n / 100)) + " Ratus";
    const sisa = terbilangHelper(n % 100);
    return (ratus + " " + sisa).trim();
  }
  if (n < 2000) {
    return ("Seribu " + terbilangHelper(n - 1000)).trim();
  }
  if (n < 1000000) {
    const ribu = terbilangHelper(Math.floor(n / 1000)) + " Ribu";
    const sisa = terbilangHelper(n % 1000);
    return (ribu + " " + sisa).trim();
  }
  if (n < 1000000000) {
    const juta = terbilangHelper(Math.floor(n / 1000000)) + " Juta";
    const sisa = terbilangHelper(n % 1000000);
    return (juta + " " + sisa).trim();
  }
  if (n < 1000000000000) {
    const milyar = terbilangHelper(Math.floor(n / 1000000000)) + " Milyar";
    const sisa = terbilangHelper(n % 1000000000);
    return (milyar + " " + sisa).trim();
  }
  return "";
}

function terbilang(angka) {
  const n = Math.floor(Math.abs(Number(angka) || 0));
  if (n === 0) return "Nol";
  return terbilangHelper(n).replace(/\s+/g, ' ').trim();
}

const getTteBadge = (name, nip) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="90" viewBox="0 0 220 90" style="border: 1px solid %23cbd5e1; border-radius: 6px; background: %23f8fafc; font-family: Arial, sans-serif; margin-top: 6px; margin-bottom: 6px; display: inline-block;">
    <rect x="0" y="0" width="220" height="90" fill="%23f8fafc" rx="6" />
    <rect x="10" y="10" width="70" height="70" fill="white" stroke="%23334155" stroke-width="1.5" />
    <path d="M15 15h10v10H15zm0 15h10v10H15zm15-15h10v10H30zm0 15h10v10H30zm15-15h10v10H45zm0 15h10v10H45zm15 0h10v10H60zm0-15h10v10H60z" fill="%23334155" />
    <path d="M20 20h20v20H20zm25 25h15v15H45z" fill="%23000" />
    <text x="90" y="22" font-size="7" font-weight="bold" fill="%230f172a" letter-spacing="0.5">TANDA TANGAN ELEKTRONIK</text>
    <text x="90" y="32" font-size="6" font-weight="bold" fill="%23475569">Sertifikat Elektronik Diterbitkan Oleh:</text>
    <text x="90" y="42" font-size="7" font-weight="black" fill="%231e3a8a">BSrE BSSN</text>
    <line x1="90" y1="48" x2="210" y2="48" stroke="%23cbd5e1" stroke-width="1" />
    <text x="90" y="58" font-size="6.5" font-weight="bold" fill="%230f172a">${name}</text>
    <text x="90" y="68" font-size="6" fill="%23475569">NIP: ${nip}</text>
    <text x="90" y="78" font-size="5" font-weight="bold" fill="%2316a34a">✓ VERIFIED &amp; SECURED BY BSSN</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${svg}`;
};

const getSafeNoSirup = (pack, metadata) => {
  const metaRup = metadata?.id_rup;
  if (metaRup && !String(metaRup).includes('.')) return String(metaRup).trim();

  const packRup = pack?.noSirup || pack?.idPaket;
  if (packRup && !String(packRup).includes('.')) return String(packRup).trim();

  try {
    const raw = localStorage.getItem('pbj_sirup_packages');
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list) && pack?.packName) {
        const cleanPName = pack.packName.toLowerCase().trim();
        const found = list.find(p => {
          const pName = (p.packName || '').toLowerCase().trim();
          return pName === cleanPName || (p.pagu && pack.pagu && Number(p.pagu) === Number(pack.pagu) && (pName.includes(cleanPName) || cleanPName.includes(pName)));
        });
        if (found?.noSirup && !String(found.noSirup).includes('.')) {
          return String(found.noSirup).trim();
        }
      }
    }
  } catch (e) {}

  return '-';
};

export default function DocPreviewModal({ isHpsExemptSelected }) {
  const {
    activeDocPreview, setActiveDocPreview,
    selectedPack,
    hpsValue, hpsPrices, negotiatedPrices,
    currentUser,
    docSettings,
    dppSpecs,
    surveyData,
    packageMetadata,
    dpaRincian,
    dpaAccounts,
    selectedNdTplId,
    selectedTplId,
    tanggalSurat,
    getPackageItems,
    autoComparator,
    comparisons,
    justifications
  } = usePPK();

  // Load daftar user dari backend atau fallback cache lokal agar data PP & PPK selalu akurat
  const [usersList, setUsersList] = useState(() => getCachedUsers());

  useEffect(() => {
    loadUsers()
      .then(({ users }) => {
        if (Array.isArray(users) && users.length > 0) {
          setUsersList(users);
        }
      })
      .catch(err => console.error('Error fetching users in DocPreviewModal:', err));
  }, []);

  const satkerId = selectedPack?.idSatker || currentUser?.idSatker || '';
  const packDept = (selectedPack?.senderDepartment || currentUser?.department || '').toLowerCase();

  const ppUser = useMemo(() => {
    if (selectedPack?.ppSnapshot?.nip) return selectedPack.ppSnapshot;
    return resolveActiveOfficial(usersList, 'PP', satkerId, packDept);
  }, [usersList, satkerId, packDept, selectedPack]);

  const ppkUser = useMemo(() => {
    if (selectedPack?.ppkSnapshot?.nip) return selectedPack.ppkSnapshot;
    if (currentUser && currentUser.role === 'PPK' && currentUser.isActive !== false) return currentUser;
    return resolveActiveOfficial(usersList, 'PPK', satkerId, packDept) || currentUser;
  }, [usersList, currentUser, satkerId, packDept, selectedPack]);

  const formatTanggalIndo = (tglStr, fallbackDateStr) => {
    const dStr = tglStr || fallbackDateStr;
    if (!dStr) return new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    try {
      const str = String(dStr).trim();
      const parts = str.split('-');
      if (parts.length === 3 && parts[0].length === 4) {
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        return new Date(year, month, day).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
      }
      return new Date(str).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
    } catch { return String(dStr); }
  };

  const getActiveSurveyData = () => {
    // Hanya tampilkan data survei NYATA
    if (surveyData && surveyData.products && surveyData.products.length > 0) {
      return surveyData;
    }
    return null;
  };

  const getPacketCategory = (packName) => {
    if (!packName) return 'ATK';
    const name = packName.toLowerCase();
    // Prioritaskan Mamin & Konsumsi
    if (name.includes('prasmanan') || name.includes('katering') || name.includes('catering')) return 'Mamin-Prasmanan';
    if (name.includes('nasi kotak') || name.includes('nasi bungkus') || name.includes('kotak')) return 'Mamin-Bungkus';
    if (name.includes('snack') || name.includes('kudapan')) return 'Mamin-Snack';
    if (name.includes('makan') || name.includes('minum') || name.includes('mamin') || name.includes('konsumsi')) return 'Mamin-Bungkus';
    // Belanja Modal
    if (name.includes('laptop') || name.includes('printer') || name.includes('komputer') || name.includes('kendaraan') || name.includes('mesin') || name.includes('elektronik') || name.includes('modal')) return 'Modal';
    if (name.includes('kertas sektoral') || name.includes('seragam dinas') || name.includes('konsolidasi')) return 'Konsolidasi';
    // Pemeliharaan Teknis (Abaikan "pemeliharaan keutuhan")
    if (name.includes('servis') || name.includes('service') || name.includes('perawatan') || (name.includes('pemeliharaan') && !name.includes('pemeliharaan keutuhan'))) return 'Pemeliharaan';
    if (name.includes('jasa')) return 'Jasa';
    return 'ATK';
  };

  const cat = getPacketCategory(selectedPack?.packName || '');
  let defaultTplId = 'TPL-006A';
  if (cat.startsWith('Mamin')) defaultTplId = 'TPL-006B';
  else if (cat === 'Modal') defaultTplId = 'TPL-006C';
  else if (cat === 'Pemeliharaan') defaultTplId = 'TPL-006F';
  else if (cat === 'Jasa' || cat === 'Konstruksi') defaultTplId = 'TPL-006D';
  else if (cat === 'Konsolidasi') defaultTplId = 'TPL-006E';

  const activeTplId = selectedTplId || selectedPack?.dppTemplateId || selectedPack?.dppSpecs?.templateId || defaultTplId;
  const isMaintenanceDoc = activeTplId === 'TPL-006F';

  const handleExportWord = async () => {
    const printSheet = document.getElementById('print-sheet');
    if (!printSheet) return;

    // Clone the print-sheet DOM node
    const clone = printSheet.cloneNode(true);

    // 1. Convert all local images (relative paths / screenshots / local blob URLs) to Base64 asynchronously
    const imgs = Array.from(clone.querySelectorAll('img'));
    for (const img of imgs) {
      const src = img.getAttribute('src');
      if (src) {
        let absoluteSrc = src;
        // Make relative paths absolute to fetch them
        if (src.startsWith('/')) {
          absoluteSrc = window.location.origin + src;
        }

        try {
          if (src.startsWith('data:image/') && !src.includes('svg+xml')) {
            // Already a valid base64 non-svg image, skip fetch
          } else {
            const res = await fetch(absoluteSrc);
            const blob = await res.blob();
            
            if (blob.type === 'image/svg+xml' || absoluteSrc.toLowerCase().includes('.svg')) {
               // Word cannot render SVG. Convert SVG to PNG using Canvas.
               const base64Png = await new Promise((resolve, reject) => {
                   const svgUrl = URL.createObjectURL(blob);
                   const imgObj = new Image();
                   imgObj.onload = () => {
                       const canvas = document.createElement('canvas');
                       canvas.width = imgObj.width || 150;
                       canvas.height = imgObj.height || 150;
                       const ctx = canvas.getContext('2d');
                       ctx.drawImage(imgObj, 0, 0);
                       resolve(canvas.toDataURL('image/png'));
                       URL.revokeObjectURL(svgUrl);
                   };
                   imgObj.onerror = reject;
                   imgObj.src = svgUrl;
               });
               img.setAttribute('src', base64Png);
            } else {
               // Compress image to JPEG to reduce data/file size of exported Word document
               const compressedBase64 = await new Promise((resolve, reject) => {
                   const imgUrl = URL.createObjectURL(blob);
                   const imgObj = new Image();
                   imgObj.onload = () => {
                       const canvas = document.createElement('canvas');
                       // Reduce resolution: max width 600px is perfect for Word layout (keeps file size tiny)
                       const maxWidth = 600;
                       let targetWidth = imgObj.width || 600;
                       let targetHeight = imgObj.height || 400;
                       
                       if (targetWidth > maxWidth) {
                           const ratio = maxWidth / targetWidth;
                           targetWidth = maxWidth;
                           targetHeight = Math.round(targetHeight * ratio);
                       }
                       
                       canvas.width = targetWidth;
                       canvas.height = targetHeight;
                       const ctx = canvas.getContext('2d');
                       ctx.drawImage(imgObj, 0, 0, targetWidth, targetHeight);
                       
                       // Export to JPEG with 0.6 quality for excellent size reduction
                       resolve(canvas.toDataURL('image/jpeg', 0.6));
                       URL.revokeObjectURL(imgUrl);
                   };
                   imgObj.onerror = (err) => {
                       URL.revokeObjectURL(imgUrl);
                       reject(err);
                   };
                   imgObj.src = imgUrl;
               });
               img.setAttribute('src', compressedBase64);
            }
          }
        } catch (err) {
          console.warn('Failed to convert image to base64 for Word export:', src, err);
        }
      }

      // Force inline styling for compatibility in Word (Exclude Logo)
      if (!img.classList.contains('logo-instansi')) {
        img.style.width = '100%';
        img.style.maxWidth = '280px';
        img.style.height = 'auto';
        img.style.display = 'block';
        img.style.margin = '4px auto';
        img.style.border = '1px solid #cbd5e1'; // slate-300
        
        // CRITICAL FOR WORD EXPORT: Explicit width attribute prevents Word from blowing up the image
        img.setAttribute('width', '450');
      } else {
        // Keep logo compact
        img.style.width = '70px';
        img.style.height = 'auto';
        img.setAttribute('width', '70');
        img.setAttribute('height', '76');
      }
    }

    // 2. Format tables for Word Compatibility (force physical borders and spacing)
    const tables = Array.from(clone.querySelectorAll('table'));
    tables.forEach(table => {
      // Exclude layout tables like Kop Surat from receiving borders
      if (table.classList.contains('no-border')) {
        table.setAttribute('border', '0');
        table.style.border = 'none';
        const cells = Array.from(table.querySelectorAll('td, th'));
        cells.forEach(cell => { cell.style.border = 'none'; });
        return;
      }

      table.setAttribute('border', '1');
      table.setAttribute('cellspacing', '0');
      table.setAttribute('cellpadding', '6');
      table.style.borderCollapse = 'collapse';
      table.style.width = '100%';
      table.style.marginBottom = '12px';
      table.style.fontSize = '10pt';

      const cells = Array.from(table.querySelectorAll('td, th'));
      cells.forEach(cell => {
        cell.style.border = '1px solid #000000';
        cell.style.padding = '6px';
      });
    });

    // 3. Convert grid of screenshots (.grid) into a 2-column Word table
    const gridDiv = clone.querySelector('.grid');
    if (gridDiv) {
      const products = Array.from(gridDiv.children);
      const table = document.createElement('table');
      table.style.width = '100%';
      table.style.borderCollapse = 'collapse';
      table.setAttribute('border', '0');
      table.setAttribute('cellspacing', '0');
      table.setAttribute('cellpadding', '8');

      let row;
      products.forEach((p, idx) => {
        if (idx % 2 === 0) {
          row = document.createElement('tr');
          table.appendChild(row);
        }
        const td = document.createElement('td');
        td.style.width = '50%';
        td.style.padding = '8px';
        td.style.verticalAlign = 'top';
        td.style.border = '1px solid #94a3b8'; // border-slate-400
        td.style.backgroundColor = '#f8fafc'; // bg-slate-50
        td.style.textAlign = 'center';

        td.innerHTML = p.innerHTML;

        // Clean up classes inside td that might confuse Word
        const img = td.querySelector('img');
        if (img) {
          img.setAttribute('width', '250');
          img.style.width = '250px';
          img.style.height = 'auto';
          img.style.margin = '4px auto';
        }

        row.appendChild(td);
      });

      if (products.length % 2 !== 0 && row) {
        const td = document.createElement('td');
        td.style.width = '50%';
        td.style.border = '1px solid #94a3b8';
        td.style.backgroundColor = '#f8fafc';
        row.appendChild(td);
      }

      gridDiv.replaceWith(table);
    }

    // 4. Convert flex signature sections into Word table
    const flexSignatures = Array.from(clone.querySelectorAll('.signature-section.flex'));
    flexSignatures.forEach(sig => {
      const flexChildren = Array.from(sig.children);
      const table = document.createElement('table');
      table.style.width = '100%';
      table.style.marginTop = '24px';
      table.setAttribute('border', '0');
      table.setAttribute('cellspacing', '0');
      table.setAttribute('cellpadding', '0');
      table.className = 'no-border';
      
      const tr = document.createElement('tr');
      flexChildren.forEach(child => {
        const td = document.createElement('td');
        if (child.classList.contains('text-center') || child.classList.contains('w-max')) {
           td.style.width = '40%';
           td.style.textAlign = 'center';
           td.style.verticalAlign = 'bottom';
        } else {
           td.style.width = '60%';
           td.style.verticalAlign = 'bottom';
        }
        td.innerHTML = child.innerHTML;
        tr.appendChild(td);
      });
      table.appendChild(tr);
      sig.replaceWith(table);
    });

    const htmlContent = clone.innerHTML;
    const header = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
      <head>
        <meta charset='utf-8'>
        <title>Dokumen</title>
        <style>
          body { font-family: 'Times New Roman', Times, serif; font-size: 12pt; line-height: 1.5; color: black; }
          @page WordSection1 {
            size: ${docSettings.paperSize === 'F4' ? '8.5in 13in' : '8.27in 11.69in'};
            margin: ${docSettings.marginTop}mm ${docSettings.marginRight}mm ${docSettings.marginBottom}mm ${docSettings.marginLeft}mm;
            mso-page-orientation: portrait;
            mso-header-margin: 35.4pt;
            mso-footer-margin: 35.4pt;
          }
          div.WordSection1 { page: WordSection1; }
          a { color: #1d4ed8; text-decoration: underline; }
          
          /* Tailwind to MS Word CSS Mapping */
          table { width: 100%; border-collapse: collapse; margin-bottom: 1em; }
          table.border-collapse td, table.border-collapse th { border: 1px solid black; padding: 4px; vertical-align: top; }
          .font-bold, font-semibold { font-weight: bold; }
          .text-center { text-align: center; }
          .text-right { text-align: right; }
          .text-justify { text-align: justify; }
          .uppercase { text-transform: uppercase; }
          .italic { font-style: italic; }
          .underline { text-decoration: underline; }
          .mb-2 { margin-bottom: 0.5rem; }
          .mb-4 { margin-bottom: 1rem; }
          .mb-6 { margin-bottom: 1.5rem; }
          .mt-2 { margin-top: 0.5rem; }
          .mt-4 { margin-top: 1rem; }
          .mt-8 { margin-top: 2rem; }
          .py-1 { padding-top: 0.25rem; padding-bottom: 0.25rem; }
          .p-1 { padding: 4px; }
          .pl-4 { padding-left: 1rem; }
          .pl-8 { padding-left: 2rem; }
          .w-full { width: 100%; }
          .w-8 { width: 2rem; }
          .w-20 { width: 5rem; }
          .w-48 { width: 12rem; }
          .space-y-1 > * + * { margin-top: 0.25rem; }
          .space-y-2 > * + * { margin-top: 0.5rem; }
          .space-y-3 > * + * { margin-top: 0.75rem; }
          .space-y-4 > * + * { margin-top: 1rem; }
          .bg-slate-100 { background-color: #f1f5f9; }
          .grid-cols-2 > div { width: 48%; display: inline-block; vertical-align: top; margin: 1%; box-sizing: border-box; }
          img { max-width: 100%; height: auto; }
          ul.list-disc { margin-left: 1.5rem; }
          .break-before-page { page-break-before: always; }
          
          /* Remove print hidden elements */
          .print\\:hidden { display: none !important; }
        </style>
      </head>
      <body>
        <div class="WordSection1">
          ${htmlContent}
        </div>
      </body>
    </html>`;
    const blob = new Blob(['\ufeff', header], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Dokumen_${activeDocPreview}.doc`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  if (!activeDocPreview || !selectedPack) return null;

  return createPortal(
    <div id="print-modal-parent" style={{ backgroundColor: 'rgba(15, 23, 42, 0.95)' }} className="fixed inset-0 backdrop-blur-md z-50 flex flex-col items-center overflow-y-auto p-4 animate-fade-in print:p-0 print:bg-white">

          {/* Style Injector to override print layout strictly for A4/F4 format */}
          <style dangerouslySetInnerHTML={{
            __html: `
            @media print {
              html, body {
                background: white !important;
                margin: 0 !important;
                padding: 0 !important;
                height: auto !important;
                overflow: visible !important;
              }
              
              body > #root {
                display: none !important;
              }
              
              body > #print-modal-parent {
                display: block !important;
                position: static !important;
                width: 100% !important;
                height: auto !important;
                overflow: visible !important;
                background: transparent !important;
                padding: 0 !important;
                margin: 0 !important;
                box-shadow: none !important;
                border: none !important;
                backdrop-filter: none !important;
              }
              
              .print\\:hidden {
                display: none !important;
                visibility: hidden !important;
              }
              
              #print-sheet {
                display: block !important;
                position: relative !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                max-width: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
                box-shadow: none !important;
                border: none !important;
                min-height: auto !important;
                background: white !important;
              }
              .bahp-sheet, #bahp-sheet {
                padding: 0 !important;
                margin: 0 !important;
                width: 100% !important;
                max-width: 100% !important;
              }
              
              /* Table formatting & pagination breaks */
              table {
                width: 100% !important;
                border-collapse: collapse !important;
                page-break-inside: auto !important;
                font-size: calc(1em - 1pt) !important;
              }
              tr {
                page-break-inside: avoid !important;
                break-inside: avoid !important;
              }
              td, th {
                page-break-inside: avoid !important;
                break-inside: avoid !important;
              }
              
              /* Prevent orphan headers */
              h1, h2, h3, h4, h5, h6 {
                page-break-after: avoid !important;
                break-after: avoid !important;
              }
              
              /* Avoid splitting signature blocks and table rows */
              .signature-section, tr {
                page-break-inside: avoid !important;
                break-inside: avoid !important;
              }
              
              .break-before-page {
                page-break-before: always !important;
                break-before: page !important;
              }
              
              /* Hide scrollbars during print */
              ::-webkit-scrollbar {
                display: none !important;
              }
              
              @page {
                size: ${docSettings.paperSize === 'F4' ? '215mm 330mm' : 'A4'} portrait; 
                margin: ${docSettings.marginTop}mm ${docSettings.marginRight}mm ${docSettings.marginBottom}mm ${docSettings.marginLeft}mm !important; 
              }
            }
          `}} />
          <div className="fixed top-4 left-4 right-4 flex flex-col md:flex-row justify-between items-center z-50 bg-white/95 border border-slate-200/90 px-6 py-3 rounded-2xl shadow-2xl backdrop-blur-md max-w-7xl mx-auto print:hidden transition-all duration-300 gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="text-slate-800 text-[11px] font-bold uppercase tracking-wider flex items-center gap-2 mr-2">
                <span className="w-2 h-2 rounded-full bg-slate-800 animate-pulse"></span>
                {activeDocPreview === 'hps' ? 'Surat Penetapan HPS' : activeDocPreview === 'nd' ? 'Nota Dinas Usulan' : activeDocPreview === 'bahp' ? 'BAHP' : activeDocPreview === 'spk' ? 'Surat Perintah Kerja (SPK)' : activeDocPreview === 'skp' ? 'Surat Kesanggupan (SKP)' : 'DPP PPK'}
              </div>
              <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200/80 gap-1">
                <button
                  type="button"
                  onClick={() => setActiveDocPreview('dpp')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${activeDocPreview === 'dpp' ? 'bg-white text-indigo-700 shadow-sm font-bold' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  DPP
                </button>
                {!isHpsExemptSelected && (
                  <button
                    type="button"
                    onClick={() => setActiveDocPreview('hps')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${activeDocPreview === 'hps' ? 'bg-white text-indigo-700 shadow-sm font-bold' : 'text-slate-600 hover:text-slate-900'}`}
                  >
                    HPS
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveDocPreview('nd')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${activeDocPreview === 'nd' ? 'bg-white text-indigo-700 shadow-sm font-bold' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  Nota Dinas
                </button>
                <button
                  type="button"
                  onClick={() => setActiveDocPreview('bahp')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${activeDocPreview === 'bahp' ? 'bg-white text-indigo-700 shadow-sm font-bold' : 'text-slate-600 hover:text-slate-900'}`}
                >
                  <span>BAHP</span>
                  {!(packageMetadata?.nomor_bahp || ['Disetujui PP', 'Menunggu TTD PPK', 'Menunggu Arsip Inaproc', 'Selesai (Arsip Lengkap)', 'Selesai (Arsip Belum Lengkap)'].includes(selectedPack?.status)) && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-bold">Draft</span>
                  )}
                </button>
                {isMaintenanceDoc && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveDocPreview('spk')}
                      className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1 ${activeDocPreview === 'spk' ? 'bg-amber-500 text-white shadow-sm' : 'text-amber-800 bg-amber-50 hover:bg-amber-100'}`}
                    >
                      <span>🛠️ SPK</span>
                      {!['Disetujui PP', 'Menunggu TTD PPK', 'Menunggu Arsip Inaproc', 'Selesai (Arsip Lengkap)', 'Selesai (Arsip Belum Lengkap)'].includes(selectedPack?.status) && (
                        <span className="text-[9px] px-1 py-0.5 rounded bg-amber-200/80 text-amber-900">Draft</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveDocPreview('skp')}
                      className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1 ${activeDocPreview === 'skp' ? 'bg-emerald-600 text-white shadow-sm' : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'}`}
                    >
                      <span>🛡️ SKP</span>
                      {!['Disetujui PP', 'Menunggu TTD PPK', 'Menunggu Arsip Inaproc', 'Selesai (Arsip Lengkap)', 'Selesai (Arsip Belum Lengkap)'].includes(selectedPack?.status) && (
                        <span className="text-[9px] px-1 py-0.5 rounded bg-emerald-200/80 text-emerald-900">Draft</span>
                      )}
                    </button>
                  </>
                )}
              </div>
            </div>
            {(() => {
              const hasNeg = !!(packageMetadata?.nomor_bahp || ['Disetujui PP', 'Menunggu TTD PPK', 'Menunggu Arsip Inaproc', 'Selesai (Arsip Lengkap)', 'Selesai (Arsip Belum Lengkap)'].includes(selectedPack?.status));
              const hasBahp = ['Disetujui PP', 'Menunggu TTD PPK', 'Menunggu Arsip Inaproc', 'Selesai (Arsip Lengkap)', 'Selesai (Arsip Belum Lengkap)'].includes(selectedPack?.status);
              const isPhaseLocked = (activeDocPreview === 'bahp' && !hasNeg) || ((activeDocPreview === 'spk' || activeDocPreview === 'skp') && !hasBahp);
              return (
                <div className="flex items-center gap-3">
                  <button 
                    onClick={() => window.location.href = '/admin/templates'}
                    className="bg-sky-100 hover:bg-sky-200 text-sky-800 font-bold text-xs px-4 py-2 rounded-xl border border-sky-300 shadow-sm transition-all flex items-center gap-1.5"
                    title="Atur Logo dan Kop Surat secara global"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Pengaturan Kop & Logo</span>
                  </button>
                  <button
                    onClick={() => window.print()}
                    disabled={isPhaseLocked}
                    title={isPhaseLocked ? 'Lengkapi negosiasi/BAHP di Panel PP sebelum mencetak dokumen final' : 'Cetak atau unduh PDF'}
                    className={`text-white text-xs font-bold px-4 py-2 rounded-xl flex items-center gap-1.5 transition-colors shadow-md shadow-emerald-600/10 ${isPhaseLocked ? 'bg-slate-400 cursor-not-allowed opacity-70' : 'bg-emerald-600 hover:bg-emerald-750'}`}
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{isPhaseLocked ? 'Menunggu Tahap PP' : 'Cetak / Unduh PDF'}</span>
                  </button>
                  <button
                    onClick={handleExportWord}
                    disabled={isPhaseLocked}
                    title={isPhaseLocked ? 'Lengkapi negosiasi/BAHP di Panel PP sebelum export Word' : 'Export dokumen ke format Word'}
                    className={`text-white text-xs font-semibold px-4 py-2 rounded-xl flex items-center gap-1.5 transition-colors ${isPhaseLocked ? 'bg-slate-400 cursor-not-allowed opacity-70' : 'bg-indigo-500 hover:bg-indigo-600'}`}
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>Export Word (.doc)</span>
                  </button>
                  <button
                    onClick={() => setActiveDocPreview(null)}
                    className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold px-4 py-2 rounded-xl transition-all border border-slate-200 flex items-center gap-1"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    Tutup
                  </button>
                </div>
              );
            })()}
          </div>

          {/* White Paper A4 Sheet */}
          <div
 id="print-sheet"

 className="bg-white text-slate-900 w-full shadow-2xl rounded-sm my-20 border border-slate-200 relative print:my-0 print:border-none print:shadow-none mx-auto flex-none focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-4 transition-shadow"
 style={{
 width: docSettings.paperSize === 'F4' ? '215mm' : '210mm',
 minHeight: docSettings.paperSize === 'F4' ? '330mm' : '297mm',
 paddingTop: activeDocPreview === 'bahp' ? '0mm' : `${docSettings.marginTop}mm`,
 paddingRight: activeDocPreview === 'bahp' ? '0mm' : `${docSettings.marginRight}mm`,
 paddingBottom: activeDocPreview === 'bahp' ? '0mm' : `${docSettings.marginBottom}mm`,
 paddingLeft: activeDocPreview === 'bahp' ? '0mm' : `${docSettings.marginLeft}mm`,
 fontFamily: docSettings.fontFamily === 'Bookman Old Style' 
 ? "'Bookman Old Style', Georgia, serif" 
 : docSettings.fontFamily === 'Arial' 
 ? "Arial, Helvetica, sans-serif" 
 : "'Times New Roman', Times, serif",
 fontSize: docSettings.fontSize || '12pt',
 lineHeight: docSettings.lineHeight || '1.15'
 }}
 >
 <div>
 {/* KOP SURAT DINAS / SATKER */}
 {docSettings.showKop && activeDocPreview !== 'bahp' && activeDocPreview !== 'skp' && (
 <div className="w-full mb-6" style={{ pageBreakInside: 'avoid', fontFamily: '"Times New Roman", Times, serif' }}>
 <table className="no-border" style={{ width: '100%', borderCollapse: 'collapse', borderBottom: '3px solid black', marginBottom: '2px' }}>
 <tbody>
 <tr>
 <td style={{ width: '15%', verticalAlign: 'middle', textAlign: 'center', paddingBottom: '10px' }}>
 <img 
 className="logo-instansi"
 src={docSettings.logoType === 'pemda' ? "https://upload.wikimedia.org/wikipedia/commons/2/25/Lambang_Kabupaten_Probolinggo.png" : docSettings.logoType === 'garuda' ? "https://upload.wikimedia.org/wikipedia/commons/2/29/Garuda_Pancasila_Coat_of_Arms_of_Indonesia.svg" : docSettings.customLogo ? docSettings.customLogo : "https://upload.wikimedia.org/wikipedia/commons/2/25/Lambang_Kabupaten_Probolinggo.png"}
 alt="Logo Instansi" 
 width="76" height="76"
 style={{ maxHeight: '76px', maxWidth: '76px', objectFit: 'contain', display: 'inline-block' }} 
 />
 </td>
 <td style={{ width: '85%', textAlign: 'center', verticalAlign: 'middle', paddingBottom: '10px' }}>
 <div style={{ fontWeight: 'bold', fontSize: '14pt', textTransform: 'uppercase', lineHeight: '1.2' }}>{docSettings.namaPemda}</div>
 <div style={{ fontWeight: 'bold', fontSize: '18pt', textTransform: 'uppercase', lineHeight: '1.2' }}>{docSettings.namaInstansi}</div>
 <div style={{ fontSize: '10pt', marginTop: '4px', fontStyle: 'italic' }}>{docSettings.alamatLengkap}</div>
 </td>
 </tr>
 </tbody>
 </table>
 <div style={{ width: '100%', borderBottom: '1px solid black' }}></div>
 </div>
 )}

 {/* DOCUMENT CONTENT */}
 {activeDocPreview === 'hps' ? (
 // SURAT PENETAPAN HPS
 <div className="space-y-4">
 <div className="text-center font-bold uppercase underline text-[13pt] tracking-wide mt-2">
 Keputusan Pejabat Pembuat Komitmen
 </div>
 <div className="text-center font-bold font-sans -mt-3 text-slate-700">
 NOMOR: 027 / 142 / PPK / 437.82 / {new Date(tanggalSurat).getFullYear()}
 </div>
 <div className="text-center font-bold uppercase tracking-wider -mt-1">
 TENTANG<br />
 PENETAPAN HARGA PERKIRAAN SENDIRI (HPS)
 </div>
 <div className="text-center font-bold uppercase text-slate-800">
 PEKERJAAN: "{selectedPack?.packName}"
 </div>

 <div className="pt-4 space-y-3">
 <p className="text-justify">
 Menimbang bahwa untuk melaksanakan ketentuan Pasal 26 Peraturan Presiden Nomor 12 Tahun 2021 tentang Perubahan atas Peraturan Presiden Nomor 16 Tahun 2018 tentang Pengadaan Barang/Jasa Pemerintah, Pejabat Pembuat Komitmen (PPK) berkewajiban untuk menyusun dan menetapkan Harga Perkiraan Sendiri (HPS).
 </p>
 <p className="text-justify">
 Mengingat Dokumen Pelaksanaan Anggaran (DPA) Nomor: DPA/A.1/1.02.01/2026 yang bersumber dari Anggaran Pendapatan dan Belanja Daerah (APBD) Kabupaten Probolinggo Tahun Anggaran {new Date(tanggalSurat).getFullYear()}.
 </p>
 <div className="text-center font-bold uppercase py-2">MEMUTUSKAN:</div>

 <div className="pl-6 relative">
 <div className="absolute left-0 top-0 font-bold">KEDUA:</div>
 <p className="text-justify pl-1">
 Menetapkan Nilai Harga Perkiraan Sendiri (HPS) untuk pekerjaan pengadaan di bawah ini:
 </p>
 </div>

 {/* Table HPS */}
 <div className="pt-2">
 <table className="w-full border-collapse border border-slate-900 ">
 <thead>
 <tr className="bg-slate-100 font-bold text-center">
 <td className="border border-slate-900 p-2 w-8">No</td>
 <td className="border border-slate-900 p-2 text-left">Nama Barang / Uraian Rincian DPA</td>
 <td className="border border-slate-900 p-2 w-16">Jumlah</td>
 <td className="border border-slate-900 p-2 w-20">Satuan</td>
 <td className="border border-slate-900 p-2">Harga / Satuan (Rp)</td>
 <td className="border border-slate-900 p-2">Harga Total HPS (Rp)</td>
 </tr>
 </thead>
 <tbody>
 {getPackageItems(selectedPack).filter(item => (item.qty === '' ? 0 : (item.qty || 0)) > 0).map((item, idx) => {
 const unitHpsPrice = hpsPrices[item.name] !== undefined ? hpsPrices[item.name] : item.price;
 const surveyProduct = surveyData?.products?.find(p => p.name === item.name);
 const displayName = surveyProduct?.name || item.name;
 return (
 <tr key={item.no}>
 <td className="border border-slate-900 p-2 text-center">{item.no}</td>
 <td className="border border-slate-900 p-2 text-left font-medium">{displayName}</td>
 <td className="border border-slate-900 p-2 text-center font-bold">{item.qty}</td>
 <td className="border border-slate-900 p-2 text-center">{item.unit}</td>
 <td className="border border-slate-900 p-2 font-mono text-right">
   {unitHpsPrice.toLocaleString()}
 </td>
 <td className="border border-slate-900 p-2 font-mono font-bold text-right">
   {(item.qty * unitHpsPrice).toLocaleString()}
 </td>
 </tr>
 );
 })}
 <tr className="bg-slate-50 font-bold">
 <td colSpan="5" className="border border-slate-900 p-2 text-right">Jumlah Total Nilai HPS (Termasuk PPN & Pajak):</td>
 <td className="border border-slate-900 p-2 text-indigo-700 font-mono font-bold text-right">
   {parseInt(hpsValue).toLocaleString()}
 </td>
 </tr>
 </tbody>
 </table>
 </div>

 <p className="font-semibold italic bg-slate-100 p-2 rounded-sm border border-slate-300">
 Terbilang: "{terbilang(hpsValue)} Rupiah"
 </p>

 <p className="text-justify">
 HPS ini disusun secara kalkulatif dengan keahlian yang dapat dipertanggungjawabkan serta berdasarkan survei harga pasar riil di wilayah Kabupaten Probolinggo demi tercapainya asas efisiensi, efektivitas, transparansi, dan akuntabilitas keuangan daerah.
 </p>
 </div>
 </div>
 ) : activeDocPreview === 'bahp' ? (
  // BERITA ACARA HASIL PEMILIHAN (BAHP E-PURCHASING)
  <BahpDocument
    templateId={(() => {
      // 1. Prioritaskan template DPP yang aktif
      if (activeTplId === 'TPL-006F') return 'pemeliharaan';
      if (activeTplId === 'TPL-006B') return 'mamin';
      if (activeTplId === 'TPL-006C') return 'modal';
      if (activeTplId === 'TPL-006D') return 'jasa';
      if (activeTplId === 'TPL-006E') return 'seragam';
      if (activeTplId === 'TPL-006A') return 'atk';

      // 2. Fallback kategori
      const cat = getPacketCategory(selectedPack?.packName || '');
      if (cat.startsWith('Mamin')) return 'mamin';
      if (cat === 'Modal') return 'modal';
      if (cat === 'Pemeliharaan') return 'pemeliharaan';
      if (cat === 'Jasa' || cat === 'Konstruksi') return 'jasa';
      if (cat === 'Konsolidasi') return 'seragam';
      return 'atk';
    })()}
    submittedPack={selectedPack}
    packageMetadata={packageMetadata}
    negotiatedItems={(() => {
      const map = {};
      const sData = getActiveSurveyData();
      const sProducts = sData?.products || [];
      const items = getPackageItems(selectedPack);
      items.forEach((item, idx) => {
        const matchedProd = sProducts.find(p => p.id === item.id || p.name === item.name) || sProducts[idx] || {};
        const tayangPrice = hpsPrices[item.name] !== undefined ? hpsPrices[item.name] : (matchedProd.price || item.price);
        const negoPrice = (negotiatedPrices && negotiatedPrices[item.name] !== undefined)
          ? negotiatedPrices[item.name]
          : tayangPrice;
        
        let sImg = matchedProd.img || matchedProd.searchImg || item.img || null;
        if (sImg && typeof sImg === 'string' && sImg.startsWith('/screenshots/')) {
          sImg = window.location.origin + sImg;
        }

        const autoComps = (matchedProd.comparators || []).map(c => {
          let cImg = c.img || c.screenshot || c.screenshotUrl || null;
          if (cImg && typeof cImg === 'string' && cImg.startsWith('/screenshots/')) {
            cImg = window.location.origin + cImg;
          }
          return {
            name: c.name || item.name,
            vendor: c.vendor || '-',
            price: c.price,
            link: c.link || c.url || 'https://e-katalog.lkpp.go.id',
            screenshotUrl: cImg
          };
        });

        const vendorName = (matchedProd.vendor && matchedProd.vendor !== 'TIDAK DITEMUKAN')
          ? matchedProd.vendor
          : (item.vendor || item.dppVendor || '-');

        const prodLink = matchedProd.link || item.link || 'https://e-katalog.lkpp.go.id';

        map[item.no] = {
          price: negoPrice,
          tayang: tayangPrice,
          vendor: vendorName,
          linkSelected: prodLink,
          screenshotUrl: sImg,
          screenshot: sImg,
          autoComparators: autoComps,
          note: 'Sesuai Hasil survei & negosiasi E-Purchasing'
        };
      });
      return map;
    })()}
    checkedItems={(() => {
      const map = {};
      const items = getPackageItems(selectedPack);
      items.forEach(item => { map[item.no] = true; });
      return map;
    })()}
    docSettings={docSettings || {}}
    user={currentUser}
    ppUser={ppUser}
    ppkUser={ppkUser}
    getPackageItems={getPackageItems}
  />
  ) : activeDocPreview === 'nd' ? (
 // NOTA DINAS USULAN PENGADAAN
 <div className="space-y-4 relative">
 {(() => {
 const templatesStr = localStorage.getItem('pbj_templates');
 let templates = DEFAULT_TEMPLATES;
 try { 
   if (templatesStr) {
     const parsed = JSON.parse(templatesStr);
     if (parsed && parsed.length > 0) templates = parsed;
   }
 } catch (e) {}
 
 const ndTemplate = templates.find(t => t.id === selectedNdTplId) || templates.find(t => t.id === 'TPL-001');
 
 if (ndTemplate) {
 let content = ndTemplate.content;
 
 // Add centered title for default Nota Dinas
 if (ndTemplate.id === 'TPL-001' && !content.includes('NOTA DINAS')) {
    content = `<div class="text-center mb-6"><div class="font-bold text-lg underline leading-none mb-1">NOTA DINAS</div><div class="leading-none">Nomor : {{nomor_nd}}</div></div>\n` + content;
 }

 // Pastikan ID RUP (SiRUP LKPP) ada di Nota Dinas jika belum ada
 if (!content.includes('{{id_rup}}') && !content.includes('{{kode_rup}}') && !/ID\s*RUP/i.test(content)) {
   if (content.includes('Sumber Dana')) {
     content = content.replace(/(Sumber Dana\s*:[^\n]*)/i, `$1\nID RUP (SiRUP) : {{id_rup}}`);
   } else if (content.includes('{{sumber_dana}}')) {
     content = content.replace(/(\{\{sumber_dana\}\}[^\n]*)/i, `$1\nID RUP (SiRUP) : {{id_rup}}`);
   } else if (content.includes('{{nilai_pagu}}')) {
     content = content.replace(/(\{\{nilai_pagu\}\}[^\n]*)/i, `$1\nID RUP (SiRUP) : {{id_rup}}`);
   }
 }
 
 // Force remove legacy signature block from cached templates to prevent duplication
 content = content.replace(/Pejabat Pembuat Komitmen \(PPK\),?[\s\S]*?\{\{nama_ppk\}\}[\s\S]*?NIP\. \{\{nip_ppk\}\}/gi, '');

 const currentDocSettingsStr = localStorage.getItem('pbj_doc_settings');
 const docSettingsFallback = currentDocSettingsStr ? JSON.parse(currentDocSettingsStr) : null;
 const nomorBase = docSettingsFallback ? (docSettingsFallback.formatNomorSurat || '027/{nomor}/BPBJ/2026') : '027/{nomor}/BPBJ/2026';
 // Replace variables
 const replacements = {
 '{{tahun_anggaran}}': packageMetadata.tahun_anggaran || new Date(tanggalSurat).getFullYear(),
  '{{nama_satker}}': currentUser?.department || 'Bagian Pengadaan Barang dan Jasa (BPBJ)',
 '{{nama_satker_kapital}}': (currentUser?.department || 'Bagian Pengadaan Barang dan Jasa (BPBJ)').toUpperCase(),
 '{{alamat_satker}}': docSettingsFallback ? docSettingsFallback.alamatLengkap : (currentUser?.department?.toLowerCase().includes('besuk') ? 'Jl. Raya Besuk Nomor 37 Besuk Probolinggo - 67283' : 'Komplek Perkantoran Pemerintah Daerah'),
 '{{nama_pekerjaan}}': selectedPack.packName || '',
 '{{nilai_pagu}}': `Rp ${(selectedPack.pagu || 0).toLocaleString()} (${terbilang(selectedPack.pagu || 0)} Rupiah)`,
 '{{sumber_dana}}': `${selectedPack.sumberDana || 'APBD'} Tahun Anggaran ${new Date(tanggalSurat).getFullYear()}`,
 '{{nama_ppk}}': ppkUser?.name || currentUser?.name || 'Handik Hariyanto, S.Kom., M.Si',
 '{{nip_ppk}}': ppkUser?.nip || currentUser?.nip || '197909102002121004',
 '{{nomor_surat}}': nomorBase.replace('{nomor}', '045.2'),
 '{{nomor_nd}}': packageMetadata.nomor_nd || nomorBase.replace('{nomor}', '011/ND'),
 '{{nama_penyedia}}': '_______________________',
 '{{hari_tanggal_acara}}': '_______________________',
 '{{waktu_acara}}': '_______________________',
 '{{tempat_acara}}': '_______________________',
 '{{nama_pejabat_pengadaan}}': ppUser?.name || 'Beni Trisna Wijaya, S.Kom',
 '{{nip_pejabat_pengadaan}}': ppUser?.nip || '198205192010011010',
 '{{nomor_ba}}': nomorBase.replace('{nomor}', '108/BAKN'),
 '{{hari_ba}}': '_______________________',
 '{{tanggal_ba}}': '_______________________',
 '{{harga_penawaran}}': '_______________________',
 '{{harga_negosiasi}}': '_______________________',
 '{{nomor_bahp}}': packageMetadata?.nomor_bahp || '[Menunggu Nomor BAHP dari PP]',
 '{{tanggal_bahp}}': packageMetadata?.tanggal_bahp ? formatTanggalIndo(packageMetadata.tanggal_bahp) : '[Menunggu Tanggal BAHP]',
 '{{nilai_hps}}': '_______________________',
 '{{nama_penyedia_terpilih}}': '_______________________',
 '{{harga_final}}': '_______________________',
 '{{tempat_penetapan}}': currentUser?.department?.toLowerCase().includes('besuk') ? 'Besuk' : (currentUser?.department || 'Probolinggo'),
 '{{nomor_sp}}': nomorBase.replace('{nomor}', '115/SP'),
 '{{alamat_penyedia}}': '_______________________',
 '{{nilai_kontrak}}': '_______________________',
 '{{waktu_penyelesaian}}': dppSpecs.waktu || packageMetadata.waktu_penyelesaian || '14 (empat belas) hari kalender',
 '{{nomor_dpp}}': packageMetadata.nomor_dpp || '................................',
 '{{tanggal_dpp}}': formatTanggalIndo(packageMetadata.tanggal_dpp || tanggalSurat),
 '{{nomor_hps}}': nomorBase.replace('{nomor}', '014/HPS'),
 '{{tanggal_hps}}': formatTanggalIndo(packageMetadata.tanggal_dpp || tanggalSurat),
 '{{lokasi_pekerjaan}}': packageMetadata.lokasi_pekerjaan || (docSettingsFallback ? docSettingsFallback.namaInstansi : 'Komplek Perkantoran Pemerintah Daerah'),
 '{{program}}': packageMetadata.program || 'Program Penunjang Urusan Pemerintahan Daerah',
 '{{kegiatan}}': packageMetadata.kegiatan || 'Penyelenggaraan Pemerintahan dan Pelayanan Publik',
 '{{sub_kegiatan}}': packageMetadata.sub_kegiatan || 'Penyediaan Barang dan Jasa Perkantoran',
 '{{mak}}': selectedPack.mak || '',
 '{{pdn}}': 'Ya',
 '{{usaha_kecil}}': 'Ya',
 '{{pra_dipa}}': selectedPack.praDipa ? 'Ya' : 'Tidak',
 '{{volume_pekerjaan}}': selectedPack.volume || '1 Paket',
 '{{uraian_pekerjaan}}': `Pengadaan ${selectedPack.packName || ''} untuk operasional`,
 '{{kode_rup}}': getSafeNoSirup(selectedPack, packageMetadata) || packageMetadata?.id_rup || '-',
 '{{id_rup}}': getSafeNoSirup(selectedPack, packageMetadata) || packageMetadata?.id_rup || '-',
 '{{id_rup_sirup}}': getSafeNoSirup(selectedPack, packageMetadata) || packageMetadata?.id_rup || '-'
 };
 
 Object.keys(replacements).forEach(key => {
 content = content.replace(new RegExp(key, 'g'), replacements[key]);
 });
 
 // Clean up excessive empty lines before signature section
 content = content.replace(/(?:<p>\s*<br\s*\/?>\s*<\/p>|\s*<br\s*\/?>){2,}/g, '<br/>');

  // Inject PPK and PP Signatures
  if (docSettings?.signatureMethodPpk === 'tte' && currentUser?.nip) {
    const ppkNipLine = `NIP. ${currentUser?.nip}`;
    const tteBadgeSrc = getTteBadge(currentUser?.name || 'PPK', currentUser?.nip);
    content = content.replace(new RegExp(ppkNipLine, 'g'), `<img src="${tteBadgeSrc}" alt="TTE PPK" style="display:block; max-height:85px; margin-top:6px; margin-bottom:4px;" />${ppkNipLine}`);
  } else if (docSettings?.ttdPpk && currentUser?.nip) {
    const ppkNipLine = `NIP. ${currentUser?.nip}`;
    const ttdPpkStyle = 'display:block; max-height:85px; max-width:250px; width:auto; height:auto; object-fit:contain; mix-blend-mode:multiply; margin-top:6px; margin-bottom:4px; filter:contrast(1.1);';
    content = content.replace(new RegExp(ppkNipLine, 'g'), `<img src="${docSettings.ttdPpk}" alt="TTD PPK" style="${ttdPpkStyle}" />${ppkNipLine}`);
  }

  if (docSettings?.signatureMethodPp === 'tte' && replacements['{{nip_pejabat_pengadaan}}'] && replacements['{{nip_pejabat_pengadaan}}'] !== '_______________________') {
    const ppNipLine = `NIP. ${replacements['{{nip_pejabat_pengadaan}}']}`;
    const tteBadgeSrc = getTteBadge(replacements['{{nama_pejabat_pengadaan}}'] || 'Pejabat Pengadaan', replacements['{{nip_pejabat_pengadaan}}']);
    content = content.replace(new RegExp(ppNipLine, 'g'), `<img src="${tteBadgeSrc}" alt="TTE PP" style="display:block; max-height:85px; margin-top:6px; margin-bottom:4px;" />${ppNipLine}`);
  } else if (docSettings?.ttdPp && replacements['{{nip_pejabat_pengadaan}}'] && replacements['{{nip_pejabat_pengadaan}}'] !== '_______________________') {
    const ppNipLine = `NIP. ${replacements['{{nip_pejabat_pengadaan}}']}`;
    content = content.replace(new RegExp(ppNipLine, 'g'), `<img src="${docSettings.ttdPp}" alt="TTD PP" style="display:block; max-height:85px; max-width:250px; width:auto; height:auto; object-fit:contain; mix-blend-mode:multiply; margin-top:6px; margin-bottom:4px; filter:contrast(1.1);" />${ppNipLine}`);
  }

 return <div style={{ whiteSpace: 'pre-wrap', wordWrap: 'break-word', textAlign: 'justify', fontSize: '12pt', fontFamily: 'Arial, sans-serif' }} dangerouslySetInnerHTML={{ __html: parseSmartColons(content) }} />;
 }
 return <div className="text-center py-10">Template Nota Dinas tidak ditemukan.</div>;
 })()}
 </div>
 ) : activeDocPreview === 'spk' ? (
  <SpkMaintenanceDocument
    selectedPack={selectedPack}
    packageMetadata={packageMetadata}
    dppSpecs={dppSpecs}
    currentUser={currentUser}
    docSettings={docSettings}
    tanggalSurat={tanggalSurat}
  />
 ) : activeDocPreview === 'skp' ? (
  <SkpMaintenanceDocument
    selectedPack={selectedPack}
    packageMetadata={packageMetadata}
    dppSpecs={dppSpecs}
    currentUser={currentUser}
    docSettings={docSettings}
    tanggalSurat={tanggalSurat}
  />
 ) : (
 // DOKUMEN PERSIAPAN PENGADAAN (DPP)
 <div className="space-y-4 relative">
{/* KOP SURAT DIHAPUS - KOP SURAT GLOBAL SUDAH ADA DI ATAS */}

 {(() => {
 const templatesStr = localStorage.getItem('pbj_templates');
 let templates = DEFAULT_TEMPLATES;
 try { 
   if (templatesStr) {
     const parsed = JSON.parse(templatesStr);
     if (parsed && parsed.length > 0) templates = parsed;
   }
 } catch (e) {}

  // Prioritaskan template ID yang dikirim oleh PPK dari selectedPack
  const pStyleTpl = selectedPack?.dppTemplateId || selectedPack?.dppSpecs?.templateId || '';
  const cat = getPacketCategory(selectedPack?.packName || '');
  let tplId = pStyleTpl;
  
  if (!tplId) {
    tplId = 'TPL-006A';
    if (cat === 'Pemeliharaan') tplId = 'TPL-006F';
    else if (cat.startsWith('Mamin')) tplId = 'TPL-006B';
    else if (cat === 'Modal') tplId = 'TPL-006C';
    else if (cat === 'Jasa' || cat === 'Konstruksi') tplId = 'TPL-006D';
    else if (cat === 'Konsolidasi') tplId = 'TPL-006E';
  }

  const activeDocTpl = selectedTplId || tplId;
  const isMaintenanceDoc = activeDocTpl === 'TPL-006F';

  const currentJenis = dppSpecs.jenisPemeliharaan || 'kendaraan';
  const mConfig = getMaintenanceConfig(currentJenis);

  // Perhitungan Anggaran HPS Jasa Pemeliharaan
  const jasaHpsItems = (dppSpecs.maintenanceHpsItems || []).filter(item => item.kategori === 'Jasa/Upah');
  const bahanHpsItems = (dppSpecs.maintenanceHpsItems || []).filter(item => item.kategori !== 'Jasa/Upah');
  const subtotalJasa = jasaHpsItems.reduce((acc, it) => acc + ((parseFloat(it.volume) || 0) * (parseFloat(it.hargaSatuan) || 0)), 0);
  const subtotalBahan = bahanHpsItems.reduce((acc, it) => acc + ((parseFloat(it.volume) || 0) * (parseFloat(it.hargaSatuan) || 0)), 0);
  const subtotalHpsBeforeTax = subtotalJasa + subtotalBahan;
  const includePpn = dppSpecs.maintenanceParams?.includePpn !== false;
  const nilaiPpn = includePpn ? Math.round(subtotalHpsBeforeTax * 0.11) : 0;
  const totalHpsPemeliharaan = subtotalHpsBeforeTax + nilaiPpn;

  let template = templates.find(t => t.id === selectedTplId) || templates.find(t => t.id === tplId);
  
  if (!template || !template.content.includes('{{komponen_dinamis_dpp}}')) {
    const fallbackId = selectedTplId || tplId || 'TPL-006B';
    const defaultFallback = DEFAULT_TEMPLATES.find(t => t.id === fallbackId);
    if (defaultFallback && defaultFallback.content.includes('{{komponen_dinamis_dpp}}')) {
      template = defaultFallback;
    }
  }
 
 if (template && template.content.includes('{{komponen_dinamis_dpp}}')) {
 // Template parsing logic
 let content = template.content;
 
 // Center the DPP title and Nomor (and entirely strip Tanggal if it was added manually at the top, to enforce Tata Naskah)
 content = content.replace(/DOKUMEN PERSIAPAN PENGADAAN \(DPP\)[\r\n]+(Nomor\s*:.*?)[\r\n]+(Tanggal\s*:.*?)?[\r\n]+/, function(match, p1, p2) {
   return `<div class="text-center mb-6"><div class="font-bold text-lg underline leading-none mb-1">DOKUMEN PERSIAPAN PENGADAAN (DPP)</div><div class="leading-none mb-6">${p1}</div></div><br/>`;
 });

 const currentDocSettingsStr = localStorage.getItem('pbj_doc_settings');
 const docSettingsFallback = currentDocSettingsStr ? JSON.parse(currentDocSettingsStr) : null;
 const nomorBase = docSettingsFallback ? (docSettingsFallback.formatNomorSurat || '027/{nomor}/BPBJ/2026') : '027/{nomor}/BPBJ/2026';
 // Replace variables
 const replacements = {
 '{{tahun_anggaran}}': packageMetadata.tahun_anggaran || new Date(tanggalSurat).getFullYear(),
 '{{nama_satker}}': currentUser?.department || 'Bagian Pengadaan Barang dan Jasa (BPBJ)',
 '{{nama_satker_kapital}}': (currentUser?.department || 'Bagian Pengadaan Barang dan Jasa (BPBJ)').toUpperCase(),
 '{{alamat_satker}}': docSettingsFallback ? docSettingsFallback.alamatLengkap : (currentUser?.department?.toLowerCase().includes('besuk') ? 'Jl. Raya Besuk Nomor 37 Besuk Probolinggo - 67283' : 'Komplek Perkantoran Pemerintah Daerah'),
 '{{nama_pekerjaan}}': selectedPack.packName || '',
 '{{nilai_pagu}}': `Rp ${(selectedPack.pagu || 0).toLocaleString()} (${terbilang(selectedPack.pagu || 0)} Rupiah)`,
 '{{sumber_dana}}': `${selectedPack.sumberDana || 'APBD'} Tahun Anggaran ${new Date(tanggalSurat).getFullYear()}`,
 '{{nama_ppk}}': ppkUser?.name || currentUser?.name || 'Handik Hariyanto, S.Kom., M.Si',
 '{{nip_ppk}}': ppkUser?.nip || currentUser?.nip || '197909102002121004',
 '{{nomor_surat}}': nomorBase.replace('{nomor}', '045.2'),
 '{{nomor_nd}}': packageMetadata.nomor_nd || nomorBase.replace('{nomor}', '011/ND'),
 '{{nama_penyedia}}': '_______________________',
 '{{hari_tanggal_acara}}': '_______________________',
 '{{waktu_acara}}': '_______________________',
 '{{tempat_acara}}': '_______________________',
 '{{nama_pejabat_pengadaan}}': ppUser?.name || 'Beni Trisna Wijaya, S.Kom',
 '{{nip_pejabat_pengadaan}}': ppUser?.nip || '198205192010011010',
 '{{nomor_ba}}': nomorBase.replace('{nomor}', '108/BAKN'),
 '{{hari_ba}}': '_______________________',
 '{{tanggal_ba}}': '_______________________',
 '{{harga_penawaran}}': '_______________________',
 '{{harga_negosiasi}}': '_______________________',
 '{{nomor_bahp}}': packageMetadata?.nomor_bahp || '[Menunggu Nomor BAHP dari PP]',
 '{{tanggal_bahp}}': packageMetadata?.tanggal_bahp ? formatTanggalIndo(packageMetadata.tanggal_bahp) : '[Menunggu Tanggal BAHP]',
 '{{nilai_hps}}': '_______________________',
 '{{nama_penyedia_terpilih}}': '_______________________',
 '{{harga_final}}': '_______________________',
 '{{tempat_penetapan}}': currentUser?.department?.toLowerCase().includes('besuk') ? 'Besuk' : (currentUser?.department || 'Probolinggo'),
 '{{nomor_sp}}': nomorBase.replace('{nomor}', '115/SP'),
 '{{alamat_penyedia}}': '_______________________',
 '{{nilai_kontrak}}': '_______________________',
 '{{waktu_penyelesaian}}': dppSpecs.waktu || packageMetadata.waktu_penyelesaian || '14 (empat belas) hari kalender',
 '{{nomor_dpp}}': packageMetadata.nomor_dpp || '................................',
 '{{tanggal_dpp}}': formatTanggalIndo(packageMetadata.tanggal_dpp || tanggalSurat),
 '{{nomor_hps}}': nomorBase.replace('{nomor}', '014/HPS'),
 '{{tanggal_hps}}': formatTanggalIndo(packageMetadata.tanggal_dpp || tanggalSurat),
 '{{lokasi_pekerjaan}}': packageMetadata.lokasi_pekerjaan || (docSettingsFallback ? docSettingsFallback.namaInstansi : 'Komplek Perkantoran Pemerintah Daerah'),
 '{{program}}': packageMetadata.program || 'Program Penunjang Urusan Pemerintahan Daerah',
 '{{kegiatan}}': packageMetadata.kegiatan || 'Penyelenggaraan Pemerintahan dan Pelayanan Publik',
 '{{sub_kegiatan}}': packageMetadata.sub_kegiatan || 'Penyediaan Barang dan Jasa Perkantoran',
 '{{mak}}': selectedPack.mak || '',
 '{{pdn}}': 'Ya',
 '{{usaha_kecil}}': 'Ya',
 '{{pra_dipa}}': selectedPack.praDipa ? 'Ya' : 'Tidak',
 '{{volume_pekerjaan}}': selectedPack.volume || '1 Paket',
 '{{uraian_pekerjaan}}': `Pengadaan ${selectedPack.packName || ''} untuk operasional`,
 '{{kode_rup}}': getSafeNoSirup(selectedPack, packageMetadata) || packageMetadata?.id_rup || '-',
 '{{id_rup}}': getSafeNoSirup(selectedPack, packageMetadata) || packageMetadata?.id_rup || '-',
 '{{id_rup_sirup}}': getSafeNoSirup(selectedPack, packageMetadata) || packageMetadata?.id_rup || '-'
 };

 Object.keys(replacements).forEach(key => {
 content = content.replace(new RegExp(key, 'g'), replacements[key]);
 });

 // Inject PPK and PP Signatures
 if (docSettings?.signatureMethodPpk === 'tte' && currentUser?.nip) {
   const ppkNipLine = `NIP. ${currentUser?.nip}`;
   const tteBadgeSrc = getTteBadge(currentUser?.name || 'PPK', currentUser?.nip);
   content = content.replace(new RegExp(ppkNipLine, 'g'), `<img src="${tteBadgeSrc}" alt="TTE PPK" style="display:block; max-height:85px; margin-top:6px; margin-bottom:4px;" />${ppkNipLine}`);
 } else if (docSettings?.ttdPpk && currentUser?.nip) {
   const ppkNipLine = `NIP. ${currentUser?.nip}`;
   const ttdPpkStyle = 'display:block; max-height:85px; max-width:250px; width:auto; height:auto; object-fit:contain; mix-blend-mode:multiply; margin-top:6px; margin-bottom:4px; filter:contrast(1.1);';
   content = content.replace(new RegExp(ppkNipLine, 'g'), `<img src="${docSettings.ttdPpk}" alt="TTD PPK" style="${ttdPpkStyle}" />${ppkNipLine}`);
 }

 if (docSettings?.signatureMethodPp === 'tte' && replacements['{{nip_pejabat_pengadaan}}'] && replacements['{{nip_pejabat_pengadaan}}'] !== '_______________________') {
   const ppNipLine = `NIP. ${replacements['{{nip_pejabat_pengadaan}}']}`;
   const tteBadgeSrc = getTteBadge(replacements['{{nama_pejabat_pengadaan}}'] || 'Pejabat Pengadaan', replacements['{{nip_pejabat_pengadaan}}']);
   content = content.replace(new RegExp(ppNipLine, 'g'), `<img src="${tteBadgeSrc}" alt="TTE PP" style="display:block; max-height:85px; margin-top:6px; margin-bottom:4px;" />${ppNipLine}`);
 } else if (docSettings?.ttdPp && replacements['{{nip_pejabat_pengadaan}}'] && replacements['{{nip_pejabat_pengadaan}}'] !== '_______________________') {
   const ppNipLine = `NIP. ${replacements['{{nip_pejabat_pengadaan}}']}`;
   content = content.replace(new RegExp(ppNipLine, 'g'), `<img src="${docSettings.ttdPp}" alt="TTD PP" style="display:block; max-height:85px; max-width:250px; width:auto; height:auto; object-fit:contain; mix-blend-mode:multiply; margin-top:6px; margin-bottom:4px; filter:contrast(1.1);" />${ppNipLine}`);
 }

 const parts = content.split('{{komponen_dinamis_dpp}}');

 return (
 <>
 <div style={{ whiteSpace: 'pre-wrap', wordWrap: 'break-word', textAlign: 'justify', fontSize: '12pt', fontFamily: 'Arial, sans-serif' }} dangerouslySetInnerHTML={{ __html: parseSmartColons(parts[0].trimEnd()) }} />
 
  {/* The Dynamic Components Section */}
  <div className="py-4 text-justify text-[12pt] font-['Arial',sans-serif] leading-relaxed">
    {/* BAB I */}
    
    <table className="w-full mb-4 mt-2 border-none">
      <tbody>
        <tr><td className="w-[30%] align-top border-none p-1">Nama Paket</td><td className="w-4 align-top border-none p-1">:</td><td className="align-top border-none p-1">{replacements['{{nama_pekerjaan}}']}</td></tr>
        <tr><td className="w-[30%] align-top border-none p-1">Instansi/Satuan Kerja</td><td className="w-4 align-top border-none p-1">:</td><td className="align-top border-none p-1">{replacements['{{nama_satker}}']}</td></tr>
        <tr><td className="w-[30%] align-top border-none p-1">Tahun Anggaran</td><td className="w-4 align-top border-none p-1">:</td><td className="align-top border-none p-1">{replacements['{{tahun_anggaran}}']}</td></tr>
        <tr><td className="w-[30%] align-top border-none p-1">Pagu Anggaran</td><td className="w-4 align-top border-none p-1">:</td><td className="align-top border-none p-1">{replacements['{{nilai_pagu}}']}</td></tr>
        <tr><td className="w-[30%] align-top border-none p-1">ID RUP</td><td className="w-4 align-top border-none p-1">:</td><td className="align-top border-none p-1">{replacements['{{kode_rup}}']}</td></tr>
        
      </tbody>
    </table>

    {isMaintenanceDoc ? (
      <>
        {/* BAB I JASA PEMELIHARAAN */}
        <div className="font-bold uppercase mt-8 mb-2 text-center">BAB I. PRIORITAS PENGGUNAAN PRODUK DALAM NEGERI (PDN) & UMK</div>
        <p className="indent-8 mb-2 text-justify">
          Mengacu pada ketentuan Pasal 66 Peraturan Presiden tentang Pengadaan Barang/Jasa Pemerintah beserta petunjuk teknis yang berlaku, serta Instruksi Presiden Nomor 2 Tahun 2022 tentang Percepatan Peningkatan Penggunaan Produk Dalam Negeri dan Produk Usaha Mikro, Usaha Kecil, dan Koperasi, proses pengadaan Jasa Pemeliharaan ini diwajibkan untuk mengutamakan penyedia jasa lokal dan penggunaan suku cadang/bahan produksi dalam negeri dengan mempedomani ketentuan sebagai berikut:
        </p>
        <ol className="list-decimal pl-12 mb-6 text-justify pr-4">
          <li className="pl-1 mb-1">Mengutamakan penyedia jasa pemeliharaan/bengkel/pelaksana teknis dari kalangan Pelaku Usaha Mikro, Usaha Kecil, dan Koperasi (UMK-Koperasi) di wilayah Kabupaten Probolinggo dan sekitarnya yang memiliki izin berusaha resmi.</li>
          <li className="pl-1 mb-1">Mengutamakan penggunaan suku cadang, pelumas, dan/atau bahan material produksi dalam negeri yang memiliki nilai Tingkat Komponen Dalam Negeri (TKDN) atau bersertifikat Standar Nasional Indonesia (SNI).</li>
          <li className="pl-1 mb-1">Penggunaan suku cadang asli pabrikan (Original Equipment Manufacturer/OEM) yang beredar resmi di Indonesia diwajibkan guna menjamin keselamatan kerja, keandalan operasional, dan garansi resmi hasil pekerjaan.</li>
        </ol>

        {/* BAB II JASA PEMELIHARAAN */}
        <div className="font-bold uppercase mt-8 mb-2 text-center">BAB II. SPESIFIKASI TEKNIS JASA PEMELIHARAAN</div>
        
        <div className="font-bold mt-5 mb-1">A. {mConfig.objekTitle}</div>
        <table className="w-full border-collapse border border-slate-900 mb-2">
          <thead>
            <tr className="bg-slate-100 font-bold text-center">
              <td className="border border-slate-900 p-1 w-8">No</td>
              {mConfig.objekColumns.map(col => (
                <td key={col.key} className="border border-slate-900 p-1">{col.label}</td>
              ))}
            </tr>
          </thead>
          <tbody>
            {(!dppSpecs.maintenanceObjects || dppSpecs.maintenanceObjects.length === 0) ? (
              <tr>
                <td colSpan={mConfig.objekColumns.length + 1} className="border border-slate-900 p-2 text-center italic text-slate-500">
                  Belum ada data objek pemeliharaan yang diinput.
                </td>
              </tr>
            ) : (
              dppSpecs.maintenanceObjects.map((obj, idx) => (
                <tr key={obj.id || idx}>
                  <td className="border border-slate-900 p-1 text-center align-top">{idx + 1}</td>
                  {mConfig.objekColumns.map(col => (
                    <td key={col.key} className="border border-slate-900 p-1 align-top">
                      {obj[col.key] || '-'}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="font-bold mt-4">B. Standar Teknis Pelaksanaan & Service Level Agreement (SLA)</div>
        <div className="pl-4 space-y-1 mb-2">
          {dppSpecs.jenisPemeliharaan === 'kendaraan' && (
            <p className="mb-1 text-justify">
              1. <strong>Lokasi Pengerjaan & Radius Bengkel:</strong> Dilaksanakan di tempat usaha/bengkel rekanan/resmi penyedia dengan jarak maksimal <strong>{dppSpecs.maintenanceParams?.jarakMaksimalBengkelKm ?? 15} km</strong> dari Kantor Kecamatan Besuk guna efisiensi mobilitas dan percepatan respon perbaikan.
            </p>
          )}
          <p className="mb-1 text-justify">
            {dppSpecs.jenisPemeliharaan === 'kendaraan' ? '2' : '1'}. <strong>Waktu & Jangka Waktu Pelaksanaan:</strong> Maksimal selama <strong>{dppSpecs.waktu || packageMetadata.waktu_penyelesaian || '14 (Empat Belas) hari kalender'}</strong>. Lokasi tujuan akhir pekerjaan berada di: <strong>{formatTitleCase(dppSpecs.tempat || packageMetadata.lokasi_pekerjaan || currentUser?.department || 'Kantor Kecamatan Besuk')}</strong>.
          </p>
          <p className="mb-1 text-justify">
            {dppSpecs.jenisPemeliharaan === 'kendaraan' ? '3' : '2'}. <strong>Jaminan Garansi Hasil Pekerjaan:</strong> Penyedia wajib memberikan jaminan/garansi hasil pemeliharaan minimal selama <strong>{dppSpecs.maintenanceParams?.masaGaransi || (dppSpecs.jenisPemeliharaan === 'gedung' ? '30 (tiga puluh) hari kalender' : '1 (satu) bulan atau 1.000 km')}</strong> terhitung sejak tanggal Berita Acara Serah Terima (BAST).
          </p>
          <p className="mb-1 text-justify">
            {dppSpecs.jenisPemeliharaan === 'kendaraan' ? '4' : '3'}. <strong>Kualifikasi Usaha Penyedia:</strong> Memiliki Nomor Induk Berusaha (NIB) dengan Klasifikasi Baku Lapangan Usaha Indonesia (KBLI): <strong>{dppSpecs.maintenanceParams?.kbli || mConfig.defaultKbli}</strong> serta NPWP valid.
          </p>
        </div>

        {dppSpecs.spesifikasiLayanan && (
          <div className="whitespace-pre-wrap text-justify mb-4 leading-relaxed indent-8">
            {dppSpecs.spesifikasiLayanan}
          </div>
        )}

        <div className="font-bold mt-4">C. {mConfig.justifikasiLabel}</div>
        <p className="indent-8 mb-4 leading-relaxed whitespace-pre-wrap text-justify">
          {dppSpecs.justifikasiMerek || mConfig.defaultJustifikasiMerek}
        </p>

        {/* BAB III JASA PEMELIHARAAN */}
        <div className="font-bold uppercase mt-8 mb-2 text-center page-break-before-avoid">
          BAB III. DOKUMEN PENGUMPULAN REFERENSI HARGA & RINCIAN HPS
        </div>
        <p className="mb-2 indent-8 text-justify">
          Dalam penyusunan Harga Perkiraan Sendiri (HPS) untuk Jasa Pemeliharaan ini, PPK mengumpulkan referensi harga yang dapat dipertanggungjawabkan melalui survei pasar, daftar harga resmi suku cadang pabrikan (pricelist OEM), standar upah/jasa servis berkala, dan/atau perbandingan harga tayang pada Katalog Elektronik (e-Katalog LKPP).
        </p>

        {(() => {
          const validItems = (dppSpecs.maintenanceHpsItems || []).filter(
            it => (it.nama && it.nama.trim() !== '') || ((parseFloat(it.hargaSatuan) || 0) > 0)
          );
          if (validItems.length === 0) {
            return (
              <p className="indent-8 mb-4 italic text-slate-700 text-justify">
                Catatan Analisis: Rincian upah tenaga kerja/mekanik tidak dicantumkan secara terpisah dalam tabel karena harga satuan jasa pemeliharaan/servis yang ditetapkan telah mencakup (termasuk) upah tenaga mekanik/teknisi terampil, biaya peralatan kerja pendukung, suku cadang dan bahan habis pakai berstandar OEM/SNI, mobilisasi, keuntungan wajar penyedia, serta seluruh pajak yang berlaku sesuai ketentuan perundang-undangan (paket servis all-in).
              </p>
            );
          }

          return (
            <>
              <div className="font-bold mb-1">
                Rincian Perhitungan HPS {subtotalJasa > 0 ? '(Jasa/Upah Tenaga Kerja & Suku Cadang/Bahan Material)' : '(Suku Cadang & Bahan Material)'}:
              </div>
              <table className="w-full border-collapse border border-slate-900 mb-2">
                <thead>
                  <tr className="bg-slate-100 font-bold text-center">
                    <td className="border border-slate-900 p-1 w-8">No</td>
                    <td className="border border-slate-900 p-1 w-28">Kategori</td>
                    <td className="border border-slate-900 p-1">Uraian Pekerjaan / Komponen</td>
                    <td className="border border-slate-900 p-1 w-16 text-center">Vol</td>
                    <td className="border border-slate-900 p-1 w-16 text-center">Satuan</td>
                    <td className="border border-slate-900 p-1 w-28 text-right">Harga Satuan (Rp)</td>
                    <td className="border border-slate-900 p-1 w-32 text-right">Total Harga (Rp)</td>
                  </tr>
                </thead>
                <tbody>
                  {validItems.map((it, idx) => {
                    const rowTotal = (parseFloat(it.volume) || 0) * (parseFloat(it.hargaSatuan) || 0);
                    return (
                      <tr key={it.id || idx}>
                        <td className="border border-slate-900 p-1 text-center align-top">{idx + 1}</td>
                        <td className="border border-slate-900 p-1 align-top text-xs font-semibold">
                          {it.kategori || 'Jasa/Upah'}
                        </td>
                        <td className="border border-slate-900 p-1 align-top">
                          <strong>{it.nama || '-'}</strong>
                        </td>
                        <td className="border border-slate-900 p-1 text-center align-top">{it.volume || 1}</td>
                        <td className="border border-slate-900 p-1 text-center align-top">{formatSatuanClean(it.satuan, it.nama)}</td>
                        <td className="border border-slate-900 p-1 text-right align-top font-mono">
                          {formatRupiahIndo(it.hargaSatuan || 0)}
                        </td>
                        <td className="border border-slate-900 p-1 text-right align-top font-mono font-semibold">
                          {formatRupiahIndo(rowTotal)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  {subtotalJasa > 0 && (
                    <tr className="bg-slate-50 font-semibold">
                      <td colSpan={6} className="border border-slate-900 p-1 text-right">Subtotal Jasa / Upah Tenaga Kerja:</td>
                      <td className="border border-slate-900 p-1 text-right font-mono">Rp {formatRupiahIndo(subtotalJasa)}</td>
                    </tr>
                  )}
                  {subtotalBahan > 0 && (
                    <tr className="bg-slate-50 font-semibold">
                      <td colSpan={6} className="border border-slate-900 p-1 text-right">Subtotal Suku Cadang / Bahan Material:</td>
                      <td className="border border-slate-900 p-1 text-right font-mono">Rp {formatRupiahIndo(subtotalBahan)}</td>
                    </tr>
                  )}
                  {includePpn && (
                    <tr className="bg-slate-50 font-semibold">
                      <td colSpan={6} className="border border-slate-900 p-1 text-right">PPN 11%:</td>
                      <td className="border border-slate-900 p-1 text-right font-mono">Rp {formatRupiahIndo(nilaiPpn)}</td>
                    </tr>
                  )}
                  <tr className="bg-slate-100 font-bold border-t-2 border-slate-900">
                    <td colSpan={6} className="border border-slate-900 p-1 text-right">TOTAL HARGA PERKIRAAN SENDIRI (HPS):</td>
                    <td className="border border-slate-900 p-1 text-right font-mono">Rp {formatRupiahIndo(totalHpsPemeliharaan)}</td>
                  </tr>
                </tfoot>
              </table>
              <p className="indent-8 mb-4 italic text-slate-700 text-justify">
                Catatan Analisis: {subtotalJasa === 0
                  ? 'Biaya upah tenaga kerja/mekanik tidak dicantumkan secara terpisah karena seluruh biaya jasa servis/pemeliharaan telah mencakup (termasuk) upah tenaga mekanik/teknisi terampil, biaya peralatan kerja pendukung, suku cadang dan bahan habis pakai berstandar OEM/SNI, mobilisasi, keuntungan wajar penyedia, serta seluruh pajak yang berlaku sesuai ketentuan perundang-undangan (paket servis all-in).'
                  : 'Seluruh harga yang tertera pada HPS telah memperhitungkan upah tenaga mekanik/teknisi terampil, biaya peralatan kerja pendukung, suku cadang dan bahan habis pakai berstandar OEM/SNI, mobilisasi, keuntungan wajar penyedia, serta seluruh pajak yang berlaku sesuai ketentuan perundang-undangan.'
                }
              </p>
            </>
          );
        })()}

        {/* BAB IV JASA PEMELIHARAAN */}
        <div className="font-bold uppercase mt-8 mb-2 text-center">BAB IV. RENCANA METODE PEMILIHAN PENYEDIA</div>
        <p className="indent-8 mb-4 text-justify">
          {(() => {
            const cleanMtd = (dppSpecs.metodePemilihan || 'E-Purchasing')
              .replace(/^dilakukan\s+melalui\s+metode\s+/i, '')
              .replace(/\.+$/, '')
              .trim();
            if (cleanMtd.toLowerCase().includes('purchasing')) {
              return (
                <>Metode pemilihan penyedia ditetapkan menggunakan: <strong>E-Purchasing melalui Katalog Elektronik (Katalog Lokal / Nasional)</strong>. Pemilihan penyedia dilakukan dengan memanfaatkan etalase produk/jasa pemeliharaan e-Katalog LKPP secara transparan, efektif, dan akuntabel sesuai ketentuan pengadaan barang/jasa pemerintah.</>
              );
            } else if (cleanMtd.toLowerCase().includes('langsung')) {
              return (
                <>Metode pemilihan penyedia ditetapkan menggunakan: <strong>Pengadaan Langsung kepada Pelaku Usaha Mikro, Usaha Kecil, dan Koperasi setempat</strong> yang memiliki kualifikasi izin usaha bengkel/pemeliharaan representatif sesuai regulasi pengadaan barang/jasa pemerintah daerah yang berlaku.</>
              );
            }
            return (
              <>Metode pemilihan penyedia ditetapkan menggunakan: <strong>{cleanMtd}</strong>.</>
            );
          })()}
        </p>

        {/* BAB V JASA PEMELIHARAAN */}
        <div className="font-bold uppercase mt-8 mb-2 text-center">
          BAB V. DRAFT RANCANGAN KONTRAK & KETENTUAN BAST
        </div>
        <p className="indent-8 mb-3 text-justify">
          {(() => {
            const isEPurchasing = (dppSpecs.metodePemilihan || 'E-Purchasing').toLowerCase().includes('purchasing');
            if (isEPurchasing) {
              return <>Rancangan kontrak menggunakan format standar <strong>Surat Pesanan (SP)</strong> yang diterbitkan langsung dan diunduh dari Sistem E-Purchasing (Katalog Elektronik LKPP). Segala hak, kewajiban, ketentuan garansi, sanksi, dan denda tunduk pada Syarat-Syarat Umum/Khusus Kontrak e-Purchasing.</>;
            }
            return <>Rancangan kontrak menggunakan format standar <strong>Surat Perintah Kerja (SPK) / Surat Perjanjian</strong> pengadaan langsung pemeliharaan yang memuat rincian lingkup pekerjaan, waktu pelaksanaan, serta jaminan mutu hasil pekerjaan.</>;
          })()}
        </p>
        <p className="indent-8 mb-4 text-justify">
          <strong>Ketentuan Penyelesaian Pekerjaan & BAST:</strong> {dppSpecs.ketentuanBAST || 'Penyelesaian pekerjaan dan pencairan pembayaran 100% (seratus persen) dilaksanakan setelah seluruh hasil pekerjaan pemeliharaan selesai dilaksanakan, dilakukan pengujian fisik/fungsi dengan hasil baik, penyerahan suku cadang bekas (untuk kendaraan), serta ditandatangani Berita Acara Serah Terima (BAST) pekerjaan oleh Pejabat Pembuat Komitmen (PPK).'}
        </p>
      </>
    ) : (
      <>
        {/* BAB I BARANG */}
        <div className="font-bold uppercase mt-8 mb-2 text-center">BAB I. PRIORITAS PENGGUNAAN PRODUK DALAM NEGERI (PDN) & UMK</div>
        <p className="indent-8 mb-2 text-justify">Berdasarkan Peraturan Presiden tentang Pengadaan Barang/Jasa Pemerintah, PPK mengutamakan penyedia dengan kualifikasi usaha kecil/koperasi serta produk dalam negeri berdasarkan tingkatan prioritas berikut:</p>
        <ol className="list-decimal pl-12 mb-6 text-justify pr-4">
          <li className="pl-1 mb-1">Produk Dalam Negeri (PDN) dengan nilai TKDN &ge; 25%.</li>
          <li className="pl-1 mb-1">PDN dengan nilai TKDN &lt; 25%.</li>
          <li className="pl-1 mb-1">Produk berlabel PDN namun belum memiliki nilai TKDN.</li>
          <li className="pl-1 mb-1">Produk Impor (jika tidak ada pilihan lokal dan disertai justifikasi).</li>
        </ol>

        {/* BAB II BARANG */}
        <div className="font-bold uppercase mt-8 mb-2 text-center">BAB II. SPESIFIKASI TEKNIS E-PURCHASING</div>
        
        <div className="font-bold mt-5 mb-1">A. Identitas Barang & Spesifikasi Mutu</div>
        <table className="w-full border-collapse border border-slate-900 mb-2">
          <thead>
            <tr className="bg-slate-100 font-bold text-center">
              <td className="border border-slate-900 p-1 w-8">No</td>
              <td className="border border-slate-900 p-1">Identitas / Nama Barang & Spesifikasi Mutu</td>
              <td className="border border-slate-900 p-1 w-16">Kuantitas</td>
              <td className="border border-slate-900 p-1 w-16">Satuan</td>
            </tr>
          </thead>
          <tbody>
            {getPackageItems(selectedPack).filter(item => (item.qty === '' ? 0 : (item.qty || 0)) > 0).map((item, idx) => {
              return (
                <tr key={item.no}>
                  <td className="border border-slate-900 p-1 text-center">{idx + 1}</td>
                  <td className="border border-slate-900 p-1">
                    <strong>{item.name}</strong>
                    {item.spesifikasi && (
                      <div style={{ marginTop: '4px', fontSize: '11px', color: '#334155' }}>
                        Spesifikasi: {item.spesifikasi}
                      </div>
                    )}
                  </td>
                  <td className="border border-slate-900 p-1 text-center">{item.qty}</td>
                  <td className="border border-slate-900 p-1 text-center">{formatSatuanClean(item.unit, item.name)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="font-bold mt-4">B. Spesifikasi Waktu dan Layanan</div>
        <p className="indent-8 mb-2 text-justify">Waktu pelaksanaan pengadaan maksimal selama <strong>{dppSpecs.waktu || packageMetadata.waktu_penyelesaian || '14 (Empat Belas) hari kalender'}</strong>. Lokasi tujuan akhir pengiriman berada di: <strong>{formatTitleCase(dppSpecs.tempat || packageMetadata.lokasi_pekerjaan || currentUser?.department || 'Kabupaten Probolinggo')}</strong>.</p>
        {dppSpecs.spesifikasiLayanan && (
          <div className="whitespace-pre-wrap text-justify mb-4 leading-relaxed indent-8">
            {dppSpecs.spesifikasiLayanan}
          </div>
        )}

        {dppSpecs.justifikasiMerek && (
          <>
            <div className="font-bold mt-4">C. Justifikasi Teknis Merek</div>
            <p className="indent-8 mb-4 leading-relaxed whitespace-pre-wrap text-justify">{dppSpecs.justifikasiMerek}</p>
          </>
        )}

        <div className="font-bold uppercase mt-8 mb-2 text-center page-break-before-avoid">
          BAB III. DOKUMEN PENGUMPULAN REFERENSI HARGA
        </div>
        <p className="mb-2 indent-8 text-justify">
          Sebagai metode pengadaan e-purchasing, dokumen Referensi Harga ini digunakan untuk membuktikan harga yang wajar.
        </p>

        <div className="pl-4 space-y-2 mb-4">
          <div className="font-bold">A. Daftar Penyedia Potensial e-Katalog</div>
          {(() => {
            const activePackItems = (getPackageItems(selectedPack) || []).filter(item => (item.qty === '' ? 0 : Number(item.qty || 0)) > 0);
            if (activePackItems.length === 0) {
              return <p className="italic text-slate-600 my-1 pb-1 ">* Seluruh item barang aktif tidak ditemukan di e-Katalog LKPP atau kuantitas dinolkan. Referensi e-Katalog tidak terlampir.</p>;
            }
            const sProducts = surveyData?.products || [];

            return (
              <table className="w-full border-collapse border border-slate-900 mb-2">
                <thead>
                  <tr className="bg-slate-100 font-bold text-center">
                    <td className="border border-slate-900 p-1 w-8">No</td>
                    <td className="border border-slate-900 p-1">Nama Barang</td>
                    <td className="border border-slate-900 p-1">Penyedia Katalog</td>
                    <td className="border border-slate-900 p-1 text-right">Harga Katalog (Rp)</td>
                  </tr>
                </thead>
                <tbody>
                  {activePackItems.flatMap((item, pIdx) => {
                    const p = sProducts.find(prod => (prod.name || '').trim().toLowerCase() === (item.name || '').trim().toLowerCase())
                           || sProducts.find(prod => prod.id === item.id)
                           || null;
                    const isFound = p && p.success && p.vendor && p.vendor !== 'TIDAK DITEMUKAN';

                    if (!isFound) {
                      return [
                        <tr key={`item-${pIdx}`}>
                          <td className="border border-slate-900 p-1 text-center font-bold">{pIdx + 1}</td>
                          <td className="border border-slate-900 p-1 text-sm font-semibold">{item.name}</td>
                          <td className="border border-slate-900 p-1 text-xs text-rose-600 italic">
                            Tidak ditemukan di e-Katalog LKPP / Belum Disurvei
                          </td>
                          <td className="border border-slate-900 p-1 text-right text-xs text-slate-400 font-mono italic">
                            -
                          </td>
                        </tr>
                      ];
                    }

                    const rows = [];
                    const totalRows = 1 + (p.comparators && p.comparators.length > 0 ? p.comparators.length : 0);
                    const effectiveKatalogPrice = (hpsPrices && hpsPrices[item.name] !== undefined && Number(hpsPrices[item.name]) > 0)
                      ? Number(hpsPrices[item.name])
                      : (p.price || 0);
                    
                    // Target penyedia (Pertama)
                    rows.push(
                      <tr key={`win-${pIdx}`}>
                        <td className="border border-slate-900 p-1 text-center font-bold" rowSpan={totalRows}>{pIdx + 1}</td>
                        <td className="border border-slate-900 p-1 text-sm font-semibold" rowSpan={totalRows}>
                          <a href={p.link} target="_blank" rel="noopener noreferrer" className="hover:text-blue-600 break-all">{p.name || item.name}</a>
                        </td>
                        <td className="border border-slate-900 p-1 text-xs text-slate-800">
                          <div className="font-semibold">{p.vendor}</div>
                          {p.link && <a href={p.link} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:text-blue-800 break-all text-[9px] print:text-[8px]">{p.link}</a>}
                        </td>
                        <td className="border border-slate-900 p-1 text-right text-xs text-slate-800 font-mono">
                          {formatRupiahIndo(effectiveKatalogPrice)}
                        </td>
                      </tr>
                    );
                    
                    // Penyedia potensial lainnya (Alternatif)
                    if (p.comparators && p.comparators.length > 0) {
                      p.comparators.forEach((comp, cIdx) => {
                        rows.push(
                          <tr key={`comp-${pIdx}-${cIdx}`}>
                            <td className="border border-slate-900 p-1 text-xs text-slate-800">
                              <div className="font-semibold">{comp.vendor}</div>
                              {comp.link && <a href={comp.link} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:text-blue-800 break-all text-[9px] print:text-[8px]">{comp.link}</a>}
                            </td>
                            <td className="border border-slate-900 p-1 text-right text-xs text-slate-800 font-mono">
                              {formatRupiahIndo(comp.price || 0)}
                            </td>
                          </tr>
                        );
                      });
                    }
                    return rows;
                  })}
                </tbody>
              </table>
            );
          })()}
        </div>

        <div className="pl-4 space-y-2 mb-4">
          <div className="font-bold">B. Estimasi Perbandingan Harga</div>
          <p className="mb-2 indent-8 text-justify">
            Berdasarkan daftar di atas, perbandingan harga (Harga DPA vs Harga Tayang e-Katalog) adalah sebagai berikut:
          </p>

        {(() => {
          const items = getPackageItems(selectedPack).filter(item => (item.qty === '' ? 0 : (item.qty || 0)) > 0);
          
          return (
            <table className="w-full border-collapse border border-slate-900 mb-2">
              <thead>
                {autoComparator ? (
                  <tr className="bg-slate-100 font-bold text-center">
                    <td className="border border-slate-900 p-1 w-8">No</td>
                    <td className="border border-slate-900 p-1">Uraian Barang</td>
                    <td className="border border-slate-900 p-1 w-24 text-right">Harga DPA</td>
                    <td className="border border-slate-900 p-1 w-64">Daftar Penyedia Potensial</td>
                    <td className="border border-slate-900 p-1">Alasan Pemilihan</td>
                  </tr>
                ) : (
                  <tr className="bg-slate-100 font-bold text-center">
                    <td className="border border-slate-900 p-1 w-8">No</td>
                    <td className="border border-slate-900 p-1">Uraian Barang</td>
                    <td className="border border-slate-900 p-1 w-24 text-right">Harga DPA</td>
                    <td className="border border-slate-900 p-1 w-24 text-right">Harga Tayang e-Katalog</td>
                    <td className="border border-slate-900 p-1">Penyedia & Tautan e-Katalog</td>
                  </tr>
                )}
              </thead>
              <tbody>
                {items.map((item, idx) => {
                  const surveyProduct = surveyData?.products?.find(p => p.name === item.name);
                  const displayName = surveyProduct?.name || item.name;
                  const hargaTayang = surveyProduct?.price ? surveyProduct.price : 0;
                  const compKey = 'ITEM-' + idx;
                  const comp = comparisons && comparisons[compKey];

                  if (autoComparator) {
                    return (
                      <tr key={item.no}>
                        <td className="border border-slate-900 p-1 text-center">{idx + 1}</td>
                        <td className="border border-slate-900 p-1 text-sm">{displayName}</td>
                        <td className="border border-slate-900 p-1 text-right text-sm font-mono">Rp {formatRupiahIndo(item.price || 0)}</td>
                        <td className="border border-slate-900 p-1">
                          <div className="mb-2">
                            <div className="text-[10px] text-slate-800">{surveyProduct?.vendor || '-'}</div>
                            <div className="text-[11px] text-slate-700 font-mono">Rp {formatRupiahIndo(hargaTayang)}</div>
                          </div>
                          {surveyProduct?.comparators && surveyProduct.comparators.length > 0 && (
                            <div className="pt-2 border-t border-slate-300 space-y-2">
                              {surveyProduct.comparators.map((c, cIdx) => (
                                <div key={cIdx}>
                                  <div className="text-[10px] text-slate-800">{c.vendor}</div>
                                  <div className="text-[11px] text-slate-700 font-mono">Rp {formatRupiahIndo(c.price || 0)}</div>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="border border-slate-900 p-1 text-[9px] align-top">
                          {comp ? (comp.alasan || (hargaTayang <= (comp.price || item.price) 
                            ? 'Rekomendasi Referensi 1 (Harga Termurah / Memenuhi Spesifikasi)' 
                            : 'Rekomendasi Referensi 1 (Sesuai Pagu DPA)')) : <span className="font-semibold text-slate-800">Satu-satunya pelaku usaha potensial di wilayah kerja</span>}
                        </td>
                      </tr>
                    );
                  } else {
                    const brandText = surveyProduct ? (surveyProduct.vendor || 'Sesuai Katalog') : 'Sesuai Kebutuhan DPA';
                    const linkHref = surveyProduct && surveyProduct.link
                      ? surveyProduct.link
                      : (surveyProduct ? getDynamicProductLink(surveyProduct.vendor, surveyProduct.name) : '');
                    return (
                      <tr key={item.no}>
                        <td className="border border-slate-900 p-1 text-center">{idx + 1}</td>
                        <td className="border border-slate-900 p-1">{item.name}</td>
                        <td className="border border-slate-900 p-1 text-right font-mono">Rp {formatRupiahIndo(item.price || 0)}</td>
                        <td className="border border-slate-900 p-1 text-right font-mono">Rp {formatRupiahIndo(hargaTayang || 0)}</td>
                        <td className="border border-slate-900 p-1 text-sm">
                          {surveyProduct && surveyProduct.success && surveyProduct.vendor !== 'TIDAK DITEMUKAN' ? (
                            <>
                              <strong>{brandText}</strong><br/>
                              <a href={linkHref} target="_blank" className="text-blue-600 break-all text-[10px]">{linkHref}</a>
                            </>
                          ) : (
                            <span className="text-slate-400 italic">Belum disurvei / tidak ditemukan</span>
                          )}
                        </td>
                      </tr>
                    );
                  }
                })}
              </tbody>
            </table>
          );
        })()}
        </div>
        <p className="indent-8 mb-4 italic text-slate-700">
          Catatan Analisis: Seluruh harga yang tertera sudah termasuk pajak yang berlaku dan keuntungan wajar, serta biaya kirim/instalasi (apabila dipersyaratkan). Hasil tangkapan layar produk e-Katalog terlampir di akhir dokumen ini.
        </p>

        {/* BAB IV BARANG */}
        <div className="font-bold uppercase mt-8 mb-2 text-center">BAB IV. RENCANA METODE PEMILIHAN PENYEDIA E-PURCHASING</div>
        <p className="indent-8 mb-3 text-justify">
          Metode pemilihan penyedia ditetapkan menggunakan: <strong>{
            (dppSpecs.metodePemilihan || 'Negosiasi Harga')
              .replace(/^dilakukan\s+melalui\s+metode\s+/i, '')
              .replace(/\.+$/, '')
              .trim()
          }</strong>.
        </p>
        <p className="indent-8 mb-4 text-justify">
          <strong>Kriteria Prioritas Jarak/Lokasi:</strong> Apabila dalam penelusuran e-Katalog LKPP atau survei pasar terdapat dua atau lebih penyedia dengan spesifikasi setara dan penawaran harga yang sama/kompetitif, Pejabat Pengadaan memprioritaskan penyedia yang berlokasi terdekat dengan kantor satuan kerja guna efisiensi waktu respon, kemudahan klaim garansi/purna jual, serta meminimalkan biaya dan risiko pengiriman.
        </p>

        {/* BAB V BARANG */}
        <div className="font-bold uppercase mt-8 mb-2 text-center">BAB V. DRAFT RANCANGAN KONTRAK (SURAT PESANAN)</div>
        <p className="indent-8 mb-3 text-justify">
          Rancangan kontrak menggunakan format standar <strong>Surat Pesanan (SP)</strong> yang diterbitkan langsung dan diunduh dari Sistem E-Purchasing (Katalog Elektronik LKPP). Segala ketentuan mengenai hak, kewajiban, tata cara pembayaran, sanksi, dan denda tunduk pada Syarat-Syarat Umum/Khusus Kontrak e-Purchasing.
        </p>
        <p className="indent-8 mb-4 text-justify">
          <strong>Ketentuan Penyelesaian Pekerjaan & BAST:</strong> {dppSpecs.ketentuanBAST || 'Penyelesaian paket pengadaan dan pencairan pembayaran 100% (seratus persen) dilaksanakan setelah seluruh hasil pekerjaan diterima dengan baik serta ditandatangani Berita Acara Serah Terima (BAST) oleh Pejabat Pembuat Komitmen (PPK).'}
        </p>
      </>
    )}
  </div>

  {parts[1] && (
    <div className="mt-2 signature-section" style={{ whiteSpace: 'pre-wrap', wordWrap: 'break-word', textAlign: 'justify', fontSize: '12pt', fontFamily: 'Arial, sans-serif', pageBreakInside: 'avoid', breakInside: 'avoid' }} dangerouslySetInnerHTML={{ __html: parseSmartColons(parts[1].trimStart()) }} />
  )}

  {/* LAMPIRAN SCREENSHOT - selalu halaman baru, setelah konten utama dan TTD pertama */}
  <div className="mt-8 break-before-page" style={{ pageBreakBefore: 'always', breakBefore: 'page' }}>
    <div className="font-bold uppercase mb-6 text-center border-b-2 border-slate-900 pb-2">LAMPIRAN: BUKTI TANGKAPAN LAYAR (SCREENSHOT) REFERENSI E-KATALOG LOKAL/NASIONAL</div>
    <p className="text-justify mb-4">Seluruh lampiran produk dari e-Katalog dan bukti tangkapan layar (screenshot) di bawah ini merupakan satu kesatuan dan bagian yang tidak terpisahkan dari dokumen Spesifikasi Teknis/DPP ini, serta menjadi lampiran Surat Pesanan apabila terjadi kesepakatan negosiasi.</p>
    
    {getActiveSurveyData() ? (() => {
      const activePackItems = (getPackageItems(selectedPack) || []).filter(item => (item.qty === '' ? 0 : Number(item.qty || 0)) > 0);
      const activeItemNames = new Set(activePackItems.map(i => (i.name || '').trim().toLowerCase()));
      const foundProducts = getActiveSurveyData().products.filter(p => {
        if (!p.success || p.vendor === 'TIDAK DITEMUKAN') return false;
        if (!activeItemNames.has((p.name || '').trim().toLowerCase())) return false;
        const hasAnyImg = !!(p.img || p.searchImg || (p.comparators && p.comparators.some(c => c.img)));
        return hasAnyImg;
      });
      if (foundProducts.length === 0) {
        return <p className="italic text-slate-600 text-center py-4 border border-dashed border-slate-300">Seluruh item barang aktif tidak ditemukan di e-Katalog LKPP atau kuantitas dinolkan. Referensi screenshot e-Katalog tidak terlampir.</p>
      }
      return (
        <div className="space-y-8">
          {foundProducts.map((p, idx) => {
            const compKey = 'ITEM-' + idx;
            const comp = comparisons && comparisons[compKey];
            const comp2 = comparisons && comparisons[compKey + '-2'];
            let imgSrc = p.img || p.searchImg;
            if (imgSrc && imgSrc.startsWith('/screenshots/')) {
              imgSrc = window.location.origin + imgSrc + '?t=' + Date.now();
            }
            const linkHref = p.link ? p.link : getDynamicProductLink(p.vendor, p.name);
            return (
              <React.Fragment key={p.id}>
                <div className="border border-slate-400 p-4 bg-slate-50 mb-4" style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}>
                   <div className="font-bold text-lg mb-4 border-b border-slate-300 pb-2">Item {idx + 1}: {p.name} <span className="text-emerald-600 text-sm">(Daftar Produk Potensial)</span></div>
                   
                   {(() => {
                     const matchedItem = activePackItems.find(i => (i.name || '').trim().toLowerCase() === (p.name || '').trim().toLowerCase() || i.id === p.id);
                     const effectivePrice = (matchedItem && hpsPrices && hpsPrices[matchedItem.name] !== undefined && Number(hpsPrices[matchedItem.name]) > 0)
                       ? Number(hpsPrices[matchedItem.name])
                       : ((hpsPrices && hpsPrices[p.name] !== undefined && Number(hpsPrices[p.name]) > 0) ? Number(hpsPrices[p.name]) : (p.price || 0));

                     const allProvs = [
                       { vendor: p.vendor, price: effectivePrice, link: linkHref, img: imgSrc },
                       ...(p.comparators || []).map(c => {
                         let cImg = c.img;
                         if (cImg && cImg.startsWith('/screenshots/')) cImg = window.location.origin + cImg + '?t=' + Date.now();
                         return { vendor: c.vendor, price: c.price, link: c.link, img: cImg };
                       })
                     ];
                     
                     return allProvs.map((prov, pIdx) => (
                       <div key={pIdx} className="border border-slate-300 bg-white mb-6 p-4 rounded-md shadow-sm" style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}>
                         {/* Info penyedia */}
                         <div className="flex justify-between items-center border-b border-slate-200 pb-2 mb-3">
                           <span className="text-xs font-bold uppercase bg-slate-100 text-slate-700 px-2 py-1 rounded border border-slate-300">
                             Penyedia Potensial {pIdx + 1}
                           </span>
                           <span className="text-sm font-bold text-slate-800">
                             {prov.vendor} — Rp {(prov.price || 0).toLocaleString('id-ID')}
                           </span>
                         </div>
                         
                         {/* Tautan */}
                         <div className="text-xs text-slate-600 mb-3 break-all">
                           🔗 <a href={prov.link} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:text-blue-800 underline">{prov.link}</a>
                         </div>
                         
                         {/* Screenshot */}
                         {prov.img ? (
                           <div className="mt-2 text-center">
                             <div className="text-xs font-semibold text-slate-500 mb-2">Bukti Tangkapan Layar — Detail Produk e-Katalog</div>
                             <img src={prov.img} alt={prov.vendor} className="w-full h-auto mx-auto border border-slate-200 shadow-sm rounded-sm" style={{ maxWidth: '100%', maxHeight: '380px', objectFit: 'contain' }} />
                           </div>
                         ) : (
                           <div className="mt-2 w-full py-8 flex flex-col items-center justify-center bg-slate-50 border-2 border-dashed border-slate-300 rounded-lg text-center">
                             <svg className="w-10 h-10 text-slate-300 mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                               <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                             </svg>
                             <span className="text-sm font-bold text-slate-500 mb-1">Screenshot Belum Ada</span>
                             <span className="text-xs text-slate-400">Klik "📸 Ambil Screenshot Bukti" di halaman persiapan survei.</span>
                           </div>
                         )}
                       </div>
                     ));
                   })()}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      );
    })() : (
      <p className="italic text-slate-500 text-center py-8 border border-dashed border-slate-300">Riwayat survei kosong. Silakan lakukan Survei Pasar Otomatis pada panel PPK untuk melampirkan data e-Katalog.</p>
    )}
  </div>

  </>
  );
  }

  // Fallback if template fails or doesn't have the placeholder
  return (
  <div className="text-center font-bold text-rose-600 p-4 border border-rose-300 rounded bg-rose-50">
    Template DPP tidak valid. Pastikan template memiliki tag {"{{komponen_dinamis_dpp}}"}
  </div>
  );
  })()}
   {/* TTD PPK GLOBAL - Muncul di akhir semua dokumen (HPS, Nota Dinas, dan DPP setelah lampiran) */}
  {activeDocPreview !== 'bahp' && activeDocPreview !== 'spk' && activeDocPreview !== 'skp' && (
 <div className="flex justify-end mt-12 pt-6 border-t-2 border-slate-900" style={{ pageBreakInside: 'avoid', breakInside: 'avoid' }}>
   <div className="w-max min-w-[14rem] px-4 text-center space-y-1">
      <div>{(docSettings?.kotaSurat || (currentUser?.department?.toLowerCase().includes('besuk') ? 'Besuk' : (currentUser?.department || 'Probolinggo')))}, {
        activeDocPreview === 'nd'
          ? formatTanggalIndo(packageMetadata.tanggal_nd || tanggalSurat)
          : formatTanggalIndo(packageMetadata.tanggal_dpp || tanggalSurat)
      }</div>
     <div className="font-bold uppercase">Pejabat Pembuat Komitmen,</div>
     {docSettings?.ttdPpk ? (
       <div className="flex justify-center">
         <img src={docSettings.ttdPpk} alt="TTD PPK" style={{ maxHeight: '85px', maxWidth: '250px', width: 'auto', height: 'auto', objectFit: 'contain', mixBlendMode: 'multiply', margin: '6px 0 4px 0', filter: 'contrast(1.2)' }} />
       </div>
     ) : (
       <div className="h-24"></div>
     )}
     <div className="font-bold uppercase underline">{currentUser?.name}</div>
     <div className="font-mono">NIP. {currentUser?.nip}</div>
   </div>
 </div>
  )}
 </div>

 </div>
 </div>
 </div>,
 document.body
  );
}
