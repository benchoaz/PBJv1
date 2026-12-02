import html2pdf from 'html2pdf.js';
import { sanitizeStrictFilename } from './docFilename';

/**
 * Mengumpulkan seluruh stylesheet aktif di halaman agar hasil render Chromium
 * 100% identik dengan tampilan Cetak Native Browser.
 */
function collectDocumentStylesHtml() {
  const cssBlocks = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = Array.from(sheet.cssRules || []);
      if (rules.length > 0) {
        cssBlocks.push(rules.map((r) => r.cssText).join('\n'));
      }
    } catch {
      // Cross-origin stylesheet, skip
    }
  }
  return `<style>${cssBlocks.join('\n')}</style>`;
}

/**
 * Mengonversi elemen DOM #print-sheet menjadi Blob file PDF (.pdf)
 * menggunakan mesin cetak native Chromium (via /api/pdf/render),
 * dengan fallback ke html2pdf.js bila layanan belum tersedia.
 */
export async function buildPdfBlobFromElement(printSheet, docSettings = {}) {
  if (!printSheet) return null;

  const clone = printSheet.cloneNode(true);
  // Hapus elemen yang disembunyikan saat cetak (tombol edit manual, badge, dll)
  clone.querySelectorAll('.print\\:hidden').forEach((el) => el.remove());

  const origin = window.location.origin;
  const origImgs = Array.from(printSheet.querySelectorAll('img'));
  const imgs = Array.from(clone.querySelectorAll('img'));
  for (let i = 0; i < imgs.length; i++) {
    const img = imgs[i];
    const origImg = origImgs[i];
    const src = img.getAttribute('src');
    if (!src || src.startsWith('data:')) continue;

    let fetchUrl = src;
    if (src.startsWith('/')) {
      fetchUrl = `${origin}${src}`;
    } else if (src.includes('/screenshots/') && !src.startsWith(origin)) {
      fetchUrl = `${origin}${src.slice(src.indexOf('/screenshots/'))}`;
    }

    let dataUrl = null;
    try {
      const res = await fetch(fetchUrl);
      if (res.ok) {
        const blob = await res.blob();
        dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });
      }
    } catch {
      // Fallback via canvas below
    }

    if (!dataUrl && origImg && origImg.complete && origImg.naturalWidth > 0) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = origImg.naturalWidth;
        canvas.height = origImg.naturalHeight;
        canvas.getContext('2d').drawImage(origImg, 0, 0);
        dataUrl = canvas.toDataURL('image/png');
      } catch {
        // Cross-origin tainted canvas, keep fetchUrl
      }
    }

    if (dataUrl) {
      img.setAttribute('src', dataUrl);
    } else if (src.startsWith('/')) {
      img.setAttribute('src', `${origin}${src}`);
    }
  }

  const marginTop = docSettings?.marginTop !== undefined ? Number(docSettings.marginTop) : 20;
  const marginBottom = docSettings?.marginBottom !== undefined ? Number(docSettings.marginBottom) : 25;
  const marginLeft = docSettings?.marginLeft !== undefined ? Number(docSettings.marginLeft) : 30;
  const marginRight = docSettings?.marginRight !== undefined ? Number(docSettings.marginRight) : 20;

  // Reset padding/shadow luar karena margin halaman ditangani oleh Chromium page.pdf di setiap halaman
  clone.style.boxShadow = 'none';
  clone.style.border = 'none';
  clone.style.margin = '0';
  clone.style.padding = '0';
  clone.style.width = '100%';
  clone.style.minHeight = 'auto';

  const fullHtml = `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    ${collectDocumentStylesHtml()}
    <style>
      html, body {
        background: #ffffff !important;
        margin: 0 !important;
        padding: 0 !important;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .print\\:hidden { display: none !important; }
      tr, img, .signature-section, .break-inside-avoid {
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }
      .break-after-avoid {
        page-break-after: avoid !important;
        break-after: avoid !important;
      }
    </style>
  </head>
  <body class="bg-white text-slate-900">
    ${clone.outerHTML}
  </body>
</html>`;

  try {
    const res = await fetch('/api/pdf/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        html: fullHtml,
        paperSize: docSettings?.paperSize || 'A4',
        marginTop,
        marginRight,
        marginBottom,
        marginLeft,
      }),
    });
    if (res.ok) {
      const pdfBlob = await res.blob();
      if (pdfBlob && pdfBlob.size > 0) {
        return pdfBlob;
      }
    }
  } catch (err) {
    console.warn('Native Chromium PDF fallback ke html2pdf:', err);
  }

  const isF4 = docSettings?.paperSize === 'F4';
  const format = isF4 ? [215, 330] : 'a4';

  const opt = {
    margin: [marginTop, marginRight, marginBottom, marginLeft],
    filename: 'dokumen.pdf',
    image: { type: 'png', quality: 1.0 },
    html2canvas: {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      logging: false,
      backgroundColor: '#ffffff',
    },
    jsPDF: {
      unit: 'mm',
      format,
      orientation: 'portrait',
    },
    pagebreak: {
      mode: ['css', 'legacy'],
      avoid: ['tr', 'img', '.signature-section', '.border-b', 'h1', 'h2', 'h3'],
    },
  };

  return await html2pdf().set(opt).from(clone).outputPdf('blob');
}

/**
 * Mengonversi elemen DOM #print-sheet menjadi Blob dokumen Word (.doc)
 * yang kompatibel dengan Microsoft Word & LibreOffice Writer.
 */
export async function buildWordBlobFromElement(printSheet, docSettings = {}) {
  if (!printSheet) return null;

  const clone = printSheet.cloneNode(true);

  // 1. Convert all images to Base64
  const imgs = Array.from(clone.querySelectorAll('img'));
  for (const img of imgs) {
    const src = img.getAttribute('src');
    if (src) {
      let absoluteSrc = src;
      if (src.startsWith('/')) {
        absoluteSrc = window.location.origin + src;
      }

      try {
        if (src.startsWith('data:image/') && !src.includes('svg+xml')) {
          // Already base64 non-svg
        } else {
          const res = await fetch(absoluteSrc);
          const blob = await res.blob();

          if (blob.type === 'image/svg+xml' || absoluteSrc.toLowerCase().includes('.svg')) {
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
            const compressedBase64 = await new Promise((resolve, reject) => {
              const imgUrl = URL.createObjectURL(blob);
              const imgObj = new Image();
              imgObj.onload = () => {
                const canvas = document.createElement('canvas');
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

    if (!img.classList.contains('logo-instansi')) {
      img.style.width = '100%';
      img.style.maxWidth = '280px';
      img.style.height = 'auto';
      img.style.display = 'block';
      img.style.margin = '4px auto';
      img.style.border = '1px solid #cbd5e1';
      img.setAttribute('width', '450');
    } else {
      img.style.width = '70px';
      img.style.height = 'auto';
      img.setAttribute('width', '70');
      img.setAttribute('height', '76');
    }
  }

  // 2. Format tables
  const tables = Array.from(clone.querySelectorAll('table'));
  tables.forEach((table) => {
    if (table.classList.contains('no-border')) {
      table.setAttribute('border', '0');
      table.style.border = 'none';
      Array.from(table.querySelectorAll('td, th')).forEach((cell) => {
        cell.style.border = 'none';
      });
      return;
    }

    table.setAttribute('border', '1');
    table.setAttribute('cellspacing', '0');
    table.setAttribute('cellpadding', '6');
    table.style.borderCollapse = 'collapse';
    table.style.width = '100%';
    table.style.marginBottom = '12px';
    table.style.fontSize = '10pt';

    Array.from(table.querySelectorAll('td, th')).forEach((cell) => {
      cell.style.border = '1px solid #000000';
      cell.style.padding = '6px';
    });
  });

  // 3. Convert .grid to 2-column Word table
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
      td.style.border = '1px solid #94a3b8';
      td.style.backgroundColor = '#f8fafc';
      td.style.textAlign = 'center';
      td.innerHTML = p.innerHTML;

      const labelEl = td.querySelector('div');
      if (labelEl) {
        labelEl.style.fontSize = '9pt';
        labelEl.style.fontWeight = 'bold';
        labelEl.style.marginBottom = '4px';
        labelEl.style.color = '#1e293b';
      }
      row.appendChild(td);
    });

    if (products.length % 2 === 1 && row) {
      const emptyTd = document.createElement('td');
      emptyTd.style.width = '50%';
      emptyTd.style.border = 'none';
      row.appendChild(emptyTd);
    }

    gridDiv.parentNode.replaceChild(table, gridDiv);
  }

  const htmlContent = clone.innerHTML;
  const pageSizeCSS =
    docSettings?.paperSize === 'F4' ? 'size: 215mm 330mm;' : 'size: 210mm 297mm;';
  const marginTop = docSettings?.marginTop !== undefined ? docSettings.marginTop : 20;
  const marginBottom = docSettings?.marginBottom !== undefined ? docSettings.marginBottom : 25;
  const marginLeft = docSettings?.marginLeft !== undefined ? docSettings.marginLeft : 30;
  const marginRight = docSettings?.marginRight !== undefined ? docSettings.marginRight : 20;
  const fontFamily =
    docSettings?.fontFamily === 'Arial'
      ? 'Arial, Helvetica, sans-serif'
      : "'Times New Roman', Times, serif";
  const fontSize = docSettings?.fontSize || '12pt';

  const header = `
    <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
      <head>
        <meta charset='utf-8'>
        <title>Dokumen PBJ</title>
        <style>
          @page WordSection1 {
            ${pageSizeCSS}
            margin: ${marginTop}mm ${marginRight}mm ${marginBottom}mm ${marginLeft}mm;
          }
          div.WordSection1 {
            page: WordSection1;
          }
          body {
            font-family: ${fontFamily};
            font-size: ${fontSize};
            line-height: 1.3;
          }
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
          .print\\:hidden { display: none !important; }
        </style>
      </head>
      <body>
        <div class="WordSection1">
          ${htmlContent}
        </div>
      </body>
    </html>`;

  return new Blob(['\ufeff', header], { type: 'application/msword' });
}

/**
 * Menghasilkan nama arsip ZIP berupa <Nama_Kegiatan>_<No>.zip
 * yang hanya mengandung huruf, angka, tanda '-' dan '_'.
 */
export function buildZipArchiveName(selectedPack, packageMetadata = {}, namaAcara = '') {
  const rawName = (
    namaAcara ||
    selectedPack?.packName ||
    packageMetadata?.sub_kegiatan ||
    packageMetadata?.kegiatan ||
    'Paket_PBJ'
  ).trim();
  const safeName = sanitizeStrictFilename(rawName, 60) || 'Paket_PBJ';

  const rawNo = (
    selectedPack?.noSirup ||
    packageMetadata?.id_rup ||
    packageMetadata?.nomor_dpp ||
    packageMetadata?.nomor_bahp ||
    ''
  ).trim();
  const isValidNo = rawNo && !rawNo.startsWith('[') && !/^\.+$/.test(rawNo);
  const safeNo = isValidNo ? sanitizeStrictFilename(rawNo, 40) : '';

  return safeNo ? `${safeName}_${safeNo}.zip` : `${safeName}.zip`;
}
