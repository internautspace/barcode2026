import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import multer from 'multer';
import * as XLSX from 'xlsx';
import archiver from 'archiver';
import { generateBarcodePdf } from './src/services/pdfService.ts';
import { getFullEAN13 } from './src/services/eanEncoder.ts';

const isProd = process.env.NODE_ENV === 'production';
const PORT = 3000;

// Cesta k lokálnímu fontu v systému (v Linux kontejnerech bývá Liberation Sans)
const SWISS_FONT_URL = 'https://grafika.dekmkt.cz/swiss/fonts/swiss-721-tl.woff';
const EAN_FONT_URL = 'https://grafika.dekmkt.cz/ean13/eanbwrp36tt.ttf';
const OCRB_FONT_URL = 'https://grafika.dekmkt.cz/swiss/fonts/ocrb.woff';

let swissFontBuffer: Buffer | null = null;
let eanFontBuffer: Buffer | null = null;
let ocrbFontBuffer: Buffer | null = null;

async function getFont(type: 'swiss' | 'ean' | 'ocrb' = 'swiss') {
  const localFileName = type === 'ean' ? 'eanbwrp36tt.ttf' : (type === 'ocrb' ? 'ocrb.woff' : 'swiss-721-tl.woff');
  const localPath = path.join(process.cwd(), localFileName);
  
  if (fs.existsSync(localPath)) {
    try {
      console.log(`Používám lokální písmo ${type} z: ${localPath}`);
      return fs.readFileSync(localPath);
    } catch (e) {
      console.error(`Chyba při čtení lokálního písma ${localPath}:`, e);
    }
  }

  const url = type === 'ean' ? EAN_FONT_URL : (type === 'ocrb' ? OCRB_FONT_URL : SWISS_FONT_URL);
  let buffer = type === 'ean' ? eanFontBuffer : (type === 'ocrb' ? ocrbFontBuffer : swissFontBuffer);

  if (buffer && buffer.length > 1000) {
    return buffer;
  }
  
  console.log(`Stahuji požadované písmo ${type} z:`, url);
  
  const urls = [url];
  if (type === 'ean') {
    urls.push('https://grafika.dekmkt.cz/swiss/fonts/ocrb.woff'); 
    urls.push('https://cdn.jsdelivr.net/gh/marwan-at-work/ocr-b-font@master/OCR-B.woff');
  } else if (type === 'ocrb') {
    urls.push('https://cdn.jsdelivr.net/gh/marwan-at-work/ocr-b-font@master/OCR-B.woff');
  } else {
    // Fallback pro Swiss
    urls.push('https://cdn.jsdelivr.net/gh/google/fonts@master/apache/robotomono/RobotoMono-Regular.ttf');
    urls.push('https://raw.githubusercontent.com/liberationfonts/liberation-fonts/master/LiberationSans-Regular.ttf');
  }

  for (const currentUrl of urls) {
    try {
      console.log(`Zkouším stáhnout ${type} z: ${currentUrl}`);
      const response = await fetch(currentUrl, { 
        cache: 'no-cache',
        signal: AbortSignal.timeout(5000) // 5s timeout
      });
      
      if (response.ok) {
        const arrayBuffer = await response.arrayBuffer();
        const newBuffer = Buffer.from(arrayBuffer);
        if (newBuffer.length > 1000) {
          if (type === 'ean') eanFontBuffer = newBuffer;
          else if (type === 'ocrb') ocrbFontBuffer = newBuffer;
          else swissFontBuffer = newBuffer;
          console.log(`Písmo ${type} úspěšně staženo z ${currentUrl}, velikost:`, newBuffer.length);
          return newBuffer;
        }
      }
    } catch (err) {
      console.error(`Chyba při stahování z ${currentUrl}:`, err);
    }
  }

  // Poslední záchrana: zkusit najít jakýkoliv font v systému (pro Linux kontejnery)
  const localPaths = [
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
    '/usr/share/fonts/TTF/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
  ];

  for (const localPath of localPaths) {
    if (fs.existsSync(localPath)) {
      try {
        const localBuffer = fs.readFileSync(localPath);
        console.log(`Používám systémový fallback font: ${localPath}`);
        return localBuffer;
      } catch (e) {
        console.error(`Chyba při čtení systémového fontu ${localPath}:`, e);
      }
    }
  }
  
  return null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  const upload = multer({ storage: multer.memoryStorage() });

  // API: Generování jednoho PDF
  app.post('/api/generate-single', async (req, res) => {
    try {
      const { text, barcodeType = 'code128' } = req.body;
      if (!text) return res.status(400).json({ error: 'Chybí kód' });

      console.log(`Generuji PDF (${barcodeType}) pro:`, text);
      
      const fontData = await getFont(barcodeType === 'ean13' ? 'ean' : 'swiss');
      let secondaryFontData = null;
      if (barcodeType === 'ean13') {
        secondaryFontData = await getFont('swiss');
      }

      if (!fontData) {
        console.error('Font data nebyla nalezena');
        return res.status(500).json({ error: 'Nepodařilo se načíst tiskový font' });
      }
      
      const pdfBytes = await generateBarcodePdf({
        text,
        barcodeType,
        widthMm: barcodeType === 'ean13' ? 54 : 54,
        heightMm: barcodeType === 'ean13' ? 31 : 24,
        fontSize: barcodeType === 'ean13' ? 12 : 10,
        fontBuffer: fontData,
        secondaryFontBuffer: secondaryFontData || undefined
      });

      console.log('PDF úspěšně vygenerováno, velikost:', pdfBytes.length);
      const displayText = barcodeType === 'ean13' ? getFullEAN13(text) : text;
      const filename = barcodeType === 'ean13' ? `barcode-EAN-${displayText}.pdf` : `barcode-${displayText}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
      res.send(Buffer.from(pdfBytes));
    } catch (err: any) {
      console.error('Chyba v /api/generate-single:', err);
      res.status(500).json({ error: err.message || 'Chyba při generování PDF' });
    }
  });

  // API: Nahrání XLSX a generování ZIPu
  app.post('/api/generate-batch', upload.single('file'), async (req, res) => {
    try {
      const excelFile = req.file;
      const barcodeType = req.body.barcodeType || 'code128';

      if (!excelFile) return res.status(400).json({ error: 'Chybí soubor' });

      const workbook = XLSX.read(excelFile.buffer, { type: 'buffer' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const data = XLSX.utils.sheet_to_json(firstSheet, { header: 1 }) as any[][];

      // Získání kódů z prvního sloupce, ignorování prázdných řádků
      const codes = data
        .map(row => row[0])
        .filter(val => val !== undefined && val !== null && String(val).trim() !== '');

      if (codes.length === 0) {
        return res.status(400).json({ error: 'V souboru nebyly nalezeny žádné kódy v prvním sloupci.' });
      }

      console.log(`Zahajuji hromadné generování ${codes.length} kódů typu ${barcodeType}`);

      const fontData = await getFont(barcodeType === 'ean13' ? 'ean' : 'swiss');
      let secondaryFontData = null;
      if (barcodeType === 'ean13') {
        secondaryFontData = await getFont('swiss');
      }

      if (!fontData) {
        throw new Error('Nepodařilo se načíst potřebné fonty pro generování.');
      }
      
      // Příprava dat pro report (kopie původních dat s přidaným sloupcem pro status)
      const reportData = [...data];
      
      // Nastavení hlaviček pro ZIP stream
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename=barcodes.zip');
      res.setHeader('Access-Control-Expose-Headers', 'X-Error-Count');

      const archive = archiver('zip', { zlib: { level: 6 } });
      const chunks: any[] = [];
      archive.on('data', (chunk) => chunks.push(chunk));
      
      let successCount = 0;
      let errorCount = 0;

      // Generování PDF pro každý řádek v Excelu
      for (let i = 0; i < reportData.length; i++) {
        const row = reportData[i];
        const code = row[0];
        
        // Přeskočit prázdné řádky, ale v reportu je nechat
        if (code === undefined || code === null || String(code).trim() === '') {
          continue;
        }

        const text = String(code).trim();

        // Validace EAN-13 před generováním
        if (barcodeType === 'ean13') {
          if (!/^\d+$/.test(text)) {
            errorCount++;
            reportData[i][1] = 'Chyba: EAN 13 musí obsahovat pouze číslice.';
            continue;
          }
          if (text.length !== 12 && text.length !== 13) {
            errorCount++;
            reportData[i][1] = 'Chyba: EAN 13 musí mít 12 nebo 13 číslic.';
            continue;
          }
          if (text.length === 13) {
            let sum = 0;
            for (let j = 0; j < 12; j++) {
              sum += parseInt(text[j]) * (j % 2 === 0 ? 1 : 3);
            }
            const checksum = (10 - (sum % 10)) % 10;
            if (checksum !== parseInt(text[12])) {
              errorCount++;
              reportData[i][1] = `Chyba: Neplatná kontrolní číslice (správně má být ${checksum}).`;
              continue;
            }
          }
        } else {
          // CODE 128 - základní kontrola na ASCII
          if (!/^[\x20-\x7F]+$/.test(text)) {
            errorCount++;
            reportData[i][1] = 'Chyba: CODE 128 obsahuje nepovolené znaky.';
            continue;
          }
        }

        try {
          const displayText = barcodeType === 'ean13' ? getFullEAN13(text) : text;
          // Vyčištění textu pro bezpečné jméno souboru
          const cleanText = displayText.replace(/[^a-z0-9.-]/gi, '_');
          const safeFileName = barcodeType === 'ean13' ? `barcode-EAN-${cleanText}.pdf` : `barcode-${cleanText}.pdf`;
          
          const pdfBytes = await generateBarcodePdf({
            text,
            barcodeType,
            widthMm: barcodeType === 'ean13' ? 54 : 54,
            heightMm: barcodeType === 'ean13' ? 31 : 24,
            fontSize: 10,
            fontBuffer: fontData,
            secondaryFontBuffer: secondaryFontData || undefined
          });
          
          if (pdfBytes && pdfBytes.length > 500) {
            archive.append(Buffer.from(pdfBytes), { name: safeFileName });
            successCount++;
            reportData[i][1] = 'OK'; // Doplnění statusu do druhého sloupce
          } else {
            const msg = 'PDF je podezřele malé';
            console.warn(`Varování: ${msg} pro kód ${text}.`);
            errorCount++;
            reportData[i][1] = msg;
          }
        } catch (err: any) {
          console.error(`Chyba u kódu ${code}:`, err.message);
          errorCount++;
          reportData[i][1] = err.message || 'Chyba při generování';
        }
      }

      // Vytvoření reportu XLSX
      const reportWS = XLSX.utils.aoa_to_sheet(reportData);
      const reportWB = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(reportWB, reportWS, 'Status');
      const reportBuffer = XLSX.write(reportWB, { type: 'buffer', bookType: 'xlsx' });
      
      // Přidání reportu do ZIPu
      archive.append(Buffer.from(reportBuffer), { name: 'vysledek_generovani.xlsx' });

      await archive.finalize();
      
      const fullBuffer = Buffer.concat(chunks);
      res.setHeader('X-Error-Count', errorCount.toString());
      res.send(fullBuffer);

      console.log(`Hromadné generování dokončeno. Úspěšně: ${successCount}, Chyby: ${errorCount}.`);
      return;

    } catch (err: any) {
      console.error('Kritická chyba v /api/generate-batch:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: err.message || 'Chyba při hromadném generování' });
      }
    }
  });

  // Vite middleware
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(process.cwd(), 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.join(process.cwd(), 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });
}

startServer();
