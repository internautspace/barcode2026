import { PDFDocument, cmyk, PDFName, PDFString } from 'pdf-lib';
import bwipjs from 'bwip-js';
import opentype from 'opentype.js';
import { encodeEAN13 } from './eanEncoder';

// Převod mm na body (1 mm = 2.83465 bodů)
const mmToPoints = (mm: number) => mm * 2.83465;

export interface BarcodeOptions {
  text: string;
  barcodeType?: 'code128' | 'ean13';
  widthMm: number;
  heightMm: number;
  fontSize: number;
  fontBuffer?: Buffer;
  secondaryFontBuffer?: Buffer;
}

/**
 * Generuje PDF s čárovým kódem (CODE 128 nebo EAN 13) splňující PDF/X-1a:2001
 * - CMYK barvy (0/0/0/100)
 * - Text převeden do křivek (outlines)
 * - PDF/X metadata a OutputIntent
 */
export async function generateBarcodePdf(options: BarcodeOptions): Promise<Uint8Array> {
  const { text, barcodeType = 'code128', widthMm, heightMm, fontSize, fontBuffer } = options;

  // 1. Vytvoření PDF dokumentu
  const pdfDoc = await PDFDocument.create();
  
  // Rozměry stránky přesně podle zadání
  const pageWidth = mmToPoints(widthMm);
  const pageHeight = mmToPoints(heightMm);
  
  const page = pdfDoc.addPage([pageWidth, pageHeight]);

  // Nastavení MediaBox a TrimBox (povinné pro PDF/X)
  page.setMediaBox(0, 0, pageWidth, pageHeight);
  page.setTrimBox(0, 0, pageWidth, pageHeight);

  // 2. Metadata pro PDF/X-1a:2001
  pdfDoc.setTitle(`Barcode ${text}`);
  pdfDoc.setCreator('Barcode Pro Generator');
  pdfDoc.setProducer('Barcode Pro Generator');
  
  // Přidání PDF/X specifických klíčů do Info dictionary
  const infoDict = pdfDoc.context.obj({
    Title: PDFString.of(`Barcode ${text}`),
    Creator: PDFString.of('Barcode Pro Generator'),
    Producer: PDFString.of('Barcode Pro Generator'),
    GTS_PDFXVersion: PDFString.of('PDF/X-1:2001'),
    GTS_PDFXConformance: PDFString.of('PDF/X-1a:2001'),
    Trapped: PDFName.of('False'),
  });
  // @ts-ignore
  pdfDoc.getInfoDict().set(PDFName.of('GTS_PDFXVersion'), PDFString.of('PDF/X-1:2001'));
  // @ts-ignore
  pdfDoc.getInfoDict().set(PDFName.of('GTS_PDFXConformance'), PDFString.of('PDF/X-1a:2001'));
  // @ts-ignore
  pdfDoc.getInfoDict().set(PDFName.of('Trapped'), PDFName.of('False'));

  // 3. OutputIntent (povinné pro PDF/X)
  const catalog = pdfDoc.catalog;
  const outputIntent = pdfDoc.context.obj({
    Type: PDFName.of('OutputIntent'),
    S: PDFName.of('GTS_PDFX'),
    OutputConditionIdentifier: PDFString.of('FOGRA51'),
    RegistryName: PDFString.of('http://www.color.org'),
    Info: PDFString.of('PSO Coated v3 (FOGRA51)'),
  });
  catalog.set(PDFName.of('OutputIntents'), pdfDoc.context.obj([outputIntent]));

  // Výpočet pozice pro vycentrování
  // Pro EAN-13 (využívá centerY)
  const centerY = pageHeight / 2;
  
  // Pro CODE 128 (využívá barcodeX, barcodeY)
  // Barcode height je 15mm (cca 42.5 bodů)
  const barcodeHeightPoints = mmToPoints(15);
  const barcodeX = (pageWidth - mmToPoints(widthMm * 0.9)) / 2;
  // Vertikální vycentrování: (pageHeight - (barcodeHeight + textHeight + gap)) / 2
  // Předpokládáme textHeight + gap cca 5mm (14 bodů)
  const barcodeY = (pageHeight - barcodeHeightPoints - 14) / 2 + 14;

  // 4. Generování čárového kódu
  if (barcodeType === 'ean13') {
    // Pro EAN-13 používáme přímo font eanbwrp36tt.ttf
    if (!fontBuffer) throw new Error('Chybí data fontu pro EAN-13');

    try {
      let font;
      try {
        // opentype.parse v Node.js prostředí umí pracovat přímo s Bufferem
        font = opentype.parse(fontBuffer);
      } catch (parseErr: any) {
        console.warn('Selhalo přímé parsování Bufferu, zkouším ArrayBuffer slice...');
        const arrayBuffer = fontBuffer.buffer.slice(
          fontBuffer.byteOffset, 
          fontBuffer.byteOffset + fontBuffer.byteLength
        );
        font = opentype.parse(arrayBuffer);
      }
      
      if (!font || !font.supported) throw new Error('Font není podporován nebo se jej nepodařilo parsovat');

      // Zakódování EAN-13 pro font
      const encodedString = encodeEAN13(text);
      const firstDigit = text[0];
      const barcodePart = encodedString.substring(1);
      
      // Vykreslení
      const eanFontSize = 48; 
      const eanPath = font.getPath(barcodePart, 0, 0, eanFontSize);
      
      // Výpočet šířek pro vycentrování
      const barcodeWidth = font.getAdvanceWidth(barcodePart, eanFontSize);
      
      // Použijeme stejný font jako pro čárový kód, abychom zajistili 100% shodu číslic.
      // Odfiltrujeme celé sub-cesty (kontury), které představují čáry kódu.
      const firstDigitPath = font.getPath(firstDigit, 0, 0, eanFontSize);
      const commands = firstDigitPath.commands;
      const subPaths: any[][] = [];
      let currentSubPath: any[] = [];
      
      for (const cmd of commands) {
        if (cmd.type === 'M' && currentSubPath.length > 0) {
          subPaths.push(currentSubPath);
          currentSubPath = [];
        }
        currentSubPath.push(cmd);
      }
      if (currentSubPath.length > 0) subPaths.push(currentSubPath);
      
      // Ponecháme pouze ty sub-cesty, které se nacházejí převážně pod baselinou (číslice).
      // Čáry v tomto fontu sahají vysoko nad baseline (velmi záporné Y v SVG souřadnicích).
      const filteredSubPaths = subPaths.filter(path => {
        let minY = Infinity;
        for (const cmd of path) {
          if ('y' in cmd) minY = Math.min(minY, (cmd as any).y);
          if ('y1' in cmd) minY = Math.min(minY, (cmd as any).y1);
          if ('y2' in cmd) minY = Math.min(minY, (cmd as any).y2);
        }
        // Číslice mají minY kolem -10 až -15 (při velikosti 48), 
        // zatímco čáry mají minY kolem -40 až -50.
        // Nastavíme -20 jako bezpečný práh pro zachování číslic.
        return minY > -25; 
      });
      
      // Pokud by filtr odstranil vše (např. jiný font), ponecháme původní příkazy
      if (filteredSubPaths.length > 0) {
        firstDigitPath.commands = filteredSubPaths.flat();
      }
      const firstDigitWidth = font.getAdvanceWidth(firstDigit, eanFontSize);

      const totalWidth = barcodeWidth + firstDigitWidth + 2; // Menší mezera
      const startX = (pageWidth - totalWidth) / 2;
      // Použijeme centerY definované nahoře, posunuto o 3.5 mm níže dle požadavku
      const eanCenterY = centerY + 5 - mmToPoints(3.5); 

      // Vykreslení první číslice (vlevo u kódu)
      // Používáme stejné centerY, protože font má číslice správně posunuté pod baseline
      page.drawSvgPath(firstDigitPath.toPathData(2), {
        x: startX,
        y: eanCenterY,
        color: cmyk(0, 0, 0, 1)
      });

      // Vykreslení čárového kódu (zbytek)
      page.drawSvgPath(eanPath.toPathData(2), { 
        x: startX + firstDigitWidth + 1, 
        y: eanCenterY, 
        color: cmyk(0, 0, 0, 1) 
      });

    } catch (err: any) {
      console.error('Chyba při generování EAN-13 fontem:', err);
      throw new Error(`Chyba EAN-13 fontu: ${err.message}`);
    }
  } else {
    // Pro CODE 128 zůstává bwip-js + Swis721
    let barcodeSvg: string;
    try {
      barcodeSvg = (bwipjs as any).toSVG({
        bcid: 'code128',
        text: text,
        scale: 5,
        height: 15,
        includetext: false,
      });
    } catch (err: any) {
      throw new Error(`Chyba bwip-js: ${err.message}`);
    }

    const viewBoxMatch = barcodeSvg.match(/viewBox="0 0 (\d+) (\d+)"/);
    if (!viewBoxMatch) throw new Error('Nepodařilo se parsovat viewBox');
    
    const svgW = parseInt(viewBoxMatch[1]);
    const targetW = pageWidth * 0.9; // 90% šířky stránky
    const scaleX = targetW / svgW;
    const actualBarcodeX = (pageWidth - targetW) / 2;

    const pathRegex = /<path[^>]*?stroke-width="(\d+)"[^>]*?d="(.*?)"/g;
    let match;

    while ((match = pathRegex.exec(barcodeSvg)) !== null) {
      const strokeWidth = parseInt(match[1]);
      const d = match[2];
      const segmentRegex = /M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/g;
      let segment;
      
      while ((segment = segmentRegex.exec(d)) !== null) {
        const x = parseFloat(segment[1]);
        const rectW = strokeWidth * scaleX;
        const rectX = actualBarcodeX + (x * scaleX) - (rectW / 2);
        
        page.drawRectangle({
          x: rectX,
          y: barcodeY,
          width: rectW,
          height: barcodeHeightPoints,
          color: cmyk(0, 0, 0, 1),
        });
      }
    }

    // Text pro CODE 128
    if (fontBuffer) {
      let font;
      try {
        font = opentype.parse(fontBuffer);
      } catch (e) {
        const arrayBuffer = fontBuffer.buffer.slice(fontBuffer.byteOffset, fontBuffer.byteOffset + fontBuffer.byteLength);
        font = opentype.parse(arrayBuffer);
      }
      const textWidth = font.getAdvanceWidth(text, fontSize);
      const textX = (pageWidth - textWidth) / 2;
      // Umístění textu pod čárový kód s dostatečným odstupem
      const textY = barcodeY - 14; 
      const path = font.getPath(text, 0, 0, fontSize);
      page.drawSvgPath(path.toPathData(2), { x: textX, y: textY, color: cmyk(0, 0, 0, 1) });
    }
  }

  return await pdfDoc.save();
}
