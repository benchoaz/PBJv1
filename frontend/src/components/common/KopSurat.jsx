import React from 'react';

const PEMDA_LOGO_URL = 'https://upload.wikimedia.org/wikipedia/commons/2/25/Lambang_Kabupaten_Probolinggo.png';
const GARUDA_LOGO_URL = 'https://upload.wikimedia.org/wikipedia/commons/2/29/Garuda_Pancasila_Coat_of_Arms_of_Indonesia.svg';

/**
 * Komponen Kop Surat resmi standar DPP (Times New Roman, garis ganda bawah).
 * Digunakan seragam di seluruh pratinjau & ekspor dokumen (DPP, Nota Dinas, HPS, BAHP, SPK, Template Manager).
 */
export default function KopSurat({
  docSettings = {},
  fallbackPemda = 'PEMERINTAH KABUPATEN PROBOLINGGO',
  fallbackInstansi = '',
  fallbackAlamat = '',
  onLogoClick,
  logoTitle,
  logoOverlay,
  className = 'w-full mb-6',
}) {
  const logoType = docSettings?.logoType || 'pemda';
  const logoSrc =
    logoType === 'pemda'
      ? PEMDA_LOGO_URL
      : logoType === 'garuda'
        ? GARUDA_LOGO_URL
        : docSettings?.customLogo || PEMDA_LOGO_URL;

  const namaPemda = docSettings?.namaPemda || fallbackPemda;
  const namaInstansi = docSettings?.namaInstansi || fallbackInstansi;
  const alamatLengkap = docSettings?.alamatLengkap || docSettings?.alamatInstansi || fallbackAlamat;

  return (
    <div
      className={className}
      style={{ pageBreakInside: 'avoid', fontFamily: '"Times New Roman", Times, serif' }}
    >
      <table
        className="no-border"
        style={{
          width: '100%',
          borderCollapse: 'collapse',
          borderBottom: '3px solid black',
          marginBottom: '2px',
        }}
      >
        <tbody>
          <tr>
            <td
              style={{
                width: '15%',
                verticalAlign: 'middle',
                textAlign: 'center',
                paddingBottom: '10px',
                cursor: onLogoClick ? 'pointer' : 'default',
              }}
              className={onLogoClick ? 'relative group/logo cursor-pointer hover:opacity-95 transition-all duration-200' : ''}
              onClick={onLogoClick}
              title={logoTitle}
            >
              <div className={onLogoClick ? 'relative inline-block' : ''}>
                <img
                  className="logo-instansi"
                  src={logoSrc}
                  alt="Logo Instansi"
                  width="76"
                  height="76"
                  style={{
                    maxHeight: '76px',
                    maxWidth: '76px',
                    objectFit: 'contain',
                    display: 'inline-block',
                  }}
                />
                {logoOverlay}
              </div>
            </td>
            <td
              style={{
                width: '85%',
                textAlign: 'center',
                verticalAlign: 'middle',
                paddingBottom: '10px',
              }}
            >
              <div
                style={{
                  fontWeight: 'bold',
                  fontSize: '14pt',
                  textTransform: 'uppercase',
                  lineHeight: '1.2',
                }}
              >
                {namaPemda}
              </div>
              <div
                style={{
                  fontWeight: 'bold',
                  fontSize: '18pt',
                  textTransform: 'uppercase',
                  lineHeight: '1.2',
                }}
              >
                {namaInstansi}
              </div>
              <div
                style={{
                  fontSize: '10pt',
                  marginTop: '4px',
                  fontStyle: 'italic',
                }}
              >
                {alamatLengkap}
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <div style={{ width: '100%', borderBottom: '1px solid black' }}></div>
    </div>
  );
}
