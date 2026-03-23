import React, { useState, useRef } from 'react';
import { Upload, Download, FileText, CheckCircle, AlertCircle, Loader2, Barcode } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { getFullEAN13 } from './services/eanEncoder';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export default function App() {
  const [activeTab, setActiveTab] = useState<'single' | 'batch'>('single');
  const [barcodeType, setBarcodeType] = useState<'code128' | 'ean13'>('code128');
  const [singleCode, setSingleCode] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [batchFile, setBatchFile] = useState<File | null>(null);
  const [status, setStatus] = useState<{ type: 'success' | 'error', message: string, isPartial?: boolean } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const validateCode = (code: string, type: 'code128' | 'ean13'): { valid: boolean; error?: string } => {
    const trimmed = code.trim();
    if (!trimmed) return { valid: false, error: 'Zadejte prosím kód.' };

    if (type === 'ean13') {
      if (!/^\d+$/.test(trimmed)) {
        return { valid: false, error: 'EAN 13 musí obsahovat pouze číslice.' };
      }
      if (trimmed.length !== 12 && trimmed.length !== 13) {
        return { valid: false, error: 'EAN 13 musí mít přesně 12 nebo 13 číslic.' };
      }
      if (trimmed.length === 13) {
        let sum = 0;
        for (let i = 0; i < 12; i++) {
          sum += parseInt(trimmed[i]) * (i % 2 === 0 ? 1 : 3);
        }
        const checksum = (10 - (sum % 10)) % 10;
        if (checksum !== parseInt(trimmed[12])) {
          return { valid: false, error: `Neplatná kontrolní číslice EAN 13. Pro kód ${trimmed.substring(0, 12)} je správná koncovka ${checksum}.` };
        }
      }
    } else {
      // CODE 128 - základní kontrola na ASCII
      if (!/^[\x20-\x7F]+$/.test(trimmed)) {
        return { valid: false, error: 'CODE 128 obsahuje nepovolené znaky (používejte standardní ASCII).' };
      }
    }

    return { valid: true };
  };

  const handleSingleGenerate = async () => {
    const validation = validateCode(singleCode, barcodeType);
    if (!validation.valid) {
      setStatus({ type: 'error', message: validation.error! });
      return;
    }

    setIsGenerating(true);
    setStatus(null);

    try {
      const response = await fetch('/api/generate-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          text: singleCode,
          barcodeType
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Generování selhalo');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const displayText = barcodeType === 'ean13' ? getFullEAN13(singleCode) : singleCode;
      const filename = barcodeType === 'ean13' ? `barcode-EAN-${displayText}.pdf` : `barcode-${displayText}.pdf`;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      setStatus({ type: 'success', message: 'PDF bylo úspěšně vygenerováno a staženo.' });
    } catch (err: any) {
      setStatus({ type: 'error', message: err.message || 'Při generování PDF došlo k chybě.' });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleBatchGenerate = async () => {
    if (!batchFile) {
      setStatus({ type: 'error', message: 'Nahrajte prosím XLSX soubor.' });
      return;
    }

    setIsGenerating(true);
    setStatus(null);

    const formData = new FormData();
    formData.append('file', batchFile);
    formData.append('barcodeType', barcodeType);

    try {
      const response = await fetch('/api/generate-batch', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Hromadné generování selhalo');
      }

      const errorCount = parseInt(response.headers.get('X-Error-Count') || '0');
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'barcodes.zip';
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      
      if (errorCount > 0) {
        setStatus({ 
          type: 'success', 
          message: 'ZIP archiv byl vygenerován, ale nebyly vygenerovány všechny požadované kódy. Podrobnosti najdete v přiloženém XLSX reportu.',
          isPartial: true
        });
      } else {
        setStatus({ type: 'success', message: 'ZIP archiv s PDF soubory byl úspěšně vygenerován.' });
      }
    } catch (err: any) {
      setStatus({ type: 'error', message: err.message || 'Při hromadném generování došlo k chybě.' });
    } finally {
      setIsGenerating(false);
    }
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setBatchFile(e.target.files[0]);
      setStatus(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F5F0] text-[#141414] font-sans p-6 md:p-12">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <header className="mb-12 flex items-center justify-between border-b border-[#141414]/10 pb-6">
          <div>
            <h1 className="text-4xl font-serif italic tracking-tight mb-2">Barcode Pro</h1>
            <p className="text-sm uppercase tracking-widest opacity-50">CODE 128 • CMYK • VECTOR PDF</p>
          </div>
          <Barcode size={48} strokeWidth={1} />
        </header>

        {/* Barcode Type Selection */}
        <div className="mb-8 flex gap-4">
          <button
            onClick={() => setBarcodeType('code128')}
            className={cn(
              "flex-1 py-4 rounded-2xl text-sm uppercase tracking-widest transition-all border",
              barcodeType === 'code128' 
                ? "bg-[#141414] text-white border-[#141414]" 
                : "bg-white text-[#141414] border-[#141414]/10 hover:border-[#141414]/30"
            )}
          >
            CODE 128
          </button>
          <button
            onClick={() => setBarcodeType('ean13')}
            className={cn(
              "flex-1 py-4 rounded-2xl text-sm uppercase tracking-widest transition-all border",
              barcodeType === 'ean13' 
                ? "bg-[#141414] text-white border-[#141414]" 
                : "bg-white text-[#141414] border-[#141414]/10 hover:border-[#141414]/30"
            )}
          >
            EAN 13
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-8 mb-12 border-b border-[#141414]/10">
          <button
            onClick={() => { setActiveTab('single'); setStatus(null); }}
            className={cn(
              "pb-4 text-sm uppercase tracking-widest transition-all relative",
              activeTab === 'single' ? "opacity-100" : "opacity-30 hover:opacity-60"
            )}
          >
            Jeden kód
            {activeTab === 'single' && <motion.div layoutId="tab" className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#141414]" />}
          </button>
          <button
            onClick={() => { setActiveTab('batch'); setStatus(null); }}
            className={cn(
              "pb-4 text-sm uppercase tracking-widest transition-all relative",
              activeTab === 'batch' ? "opacity-100" : "opacity-30 hover:opacity-60"
            )}
          >
            Hromadné (XLSX)
            {activeTab === 'batch' && <motion.div layoutId="tab" className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#141414]" />}
          </button>
        </div>

        {/* Content */}
        <main className="bg-white rounded-3xl p-8 md:p-12 shadow-sm border border-[#141414]/5">
          <AnimatePresence mode="wait">
            {activeTab === 'single' ? (
              <motion.div
                key="single"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-8"
              >
                <div className="space-y-4">
                  <label className="text-xs uppercase tracking-widest opacity-50 font-bold">Hodnota čárového kódu</label>
                  <input
                    type="text"
                    value={singleCode}
                    onChange={(e) => setSingleCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        handleSingleGenerate();
                      }
                    }}
                    placeholder={barcodeType === 'ean13' ? "Např. 859123456789" : "Např. ABC-12345"}
                    className="w-full text-2xl font-mono p-4 border-b-2 border-[#141414]/10 focus:border-[#141414] outline-none transition-colors"
                  />
                </div>

                <button
                  onClick={handleSingleGenerate}
                  disabled={isGenerating}
                  className="w-full bg-[#141414] text-white py-6 rounded-2xl flex items-center justify-center gap-3 hover:bg-[#252525] transition-colors disabled:opacity-50"
                >
                  {isGenerating ? <Loader2 className="animate-spin" /> : <Download size={20} />}
                  <span className="uppercase tracking-widest font-bold">Generovat PDF</span>
                </button>
              </motion.div>
            ) : (
              <motion.div
                key="batch"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-8"
              >
                <div 
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-[#141414]/10 rounded-3xl p-12 flex flex-col items-center justify-center gap-4 cursor-pointer hover:border-[#141414]/30 transition-all"
                >
                  <div className="w-16 h-16 bg-[#F5F5F0] rounded-full flex items-center justify-center">
                    <Upload size={24} className="opacity-50" />
                  </div>
                  <div className="text-center">
                    <p className="font-bold uppercase tracking-widest text-sm mb-1">
                      {batchFile ? batchFile.name : "Nahrajte XLSX soubor"}
                    </p>
                    <p className="text-xs opacity-50">Kódy musí být v prvním sloupci</p>
                  </div>
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={onFileChange}
                    accept=".xlsx"
                    className="hidden"
                  />
                </div>
                <button
                  onClick={handleBatchGenerate}
                  disabled={isGenerating || !batchFile}
                  className="w-full bg-[#141414] text-white py-6 rounded-2xl flex items-center justify-center gap-3 hover:bg-[#252525] transition-colors disabled:opacity-50"
                >
                  {isGenerating ? <Loader2 className="animate-spin" /> : <FileText size={20} />}
                  <span className="uppercase tracking-widest font-bold">Generovat ZIP s PDF</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Status Messages */}
          <AnimatePresence>
            {status && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                className={cn(
                  "mt-8 p-4 rounded-xl flex items-center gap-3 text-sm font-medium",
                  status.type === 'success' 
                    ? (status.isPartial ? "bg-red-50 text-red-700 border border-red-200" : "bg-emerald-50 text-emerald-700") 
                    : "bg-red-50 text-red-700"
                )}
              >
                {status.type === 'success' && !status.isPartial ? <CheckCircle size={18} /> : <AlertCircle size={18} />}
                {status.message}
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* Info Section */}
        <footer className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-8 opacity-50 text-[10px] uppercase tracking-[0.2em]">
          <div className="flex flex-col gap-2">
            <span className="font-bold">Specifikace</span>
            <span>{barcodeType === 'ean13' ? 'EAN 13 • 54x31mm' : 'CODE 128 • 54x24mm'}</span>
          </div>
          <div className="flex flex-col gap-2">
            <span className="font-bold">Barva</span>
            <span>CMYK 0/0/0/100</span>
          </div>
          <div className="flex flex-col gap-2">
            <span className="font-bold">Typografie</span>
            <span>Swis721 TL / EANBWRP36TT (Vektory)</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
