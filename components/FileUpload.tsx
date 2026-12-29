import React, { useState, useEffect } from 'react';
import { Language, TRANSLATIONS } from '../translations';
import { renderPdfFileToImages } from '../utils/pdfToImages';

export interface ExtractFeedback {
  type: 'success' | 'warning' | 'error';
  message: string;
}

interface FileUploadProps {
  label: string;
  onFileSelect: (base64: string, ocrFiles?: string[]) => void;
  id: string;
  lang?: Language;
  value?: string;
  hasError?: boolean;
  hint?: string;
  isExtracting?: boolean;
  extractFeedback?: ExtractFeedback | null;
}

const FileUpload: React.FC<FileUploadProps> = ({
  label,
  onFileSelect,
  id,
  lang = 'pt',
  value,
  hasError = false,
  hint,
  isExtracting = false,
  extractFeedback = null,
}) => {
  const t = TRANSLATIONS[lang];
  const [preview, setPreview] = useState<string | null>(value || null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [fileType, setFileType] = useState<'image' | 'pdf' | null>(
    value ? (value.startsWith('data:application/pdf') ? 'pdf' : 'image') : null
  );

  useEffect(() => {
    if (value) {
      setPreview(value);
      setFileType(value.startsWith('data:application/pdf') ? 'pdf' : 'image');
    } else if (value === '') {
      setPreview(null);
      setFileType(null);
    }
  }, [value]);

  const resizeImage = (img: HTMLImageElement, maxDimension: number, quality: number): string => {
    const canvas = document.createElement('canvas');
    let width = img.width;
    let height = img.height;

    if (width > maxDimension || height > maxDimension) {
      if (width > height) {
        height = Math.round((height * maxDimension) / width);
        width = maxDimension;
      } else {
        width = Math.round((width * maxDimension) / height);
        height = maxDimension;
      }
    }

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL('image/jpeg', quality);
    }
    return '';
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve((e.target?.result as string) || '');
      reader.onerror = () => reject(new Error('Falha ao ler o arquivo selecionado.'));
      reader.readAsDataURL(file);
    });

  const normalizePdfDataUrl = (rawDataUrl: string): string => {
    if (!rawDataUrl) return rawDataUrl;
    const commaIdx = rawDataUrl.indexOf(',');
    if (commaIdx === -1) return rawDataUrl;
    const base64Part = rawDataUrl.slice(commaIdx + 1);
    return `data:application/pdf;base64,${base64Part}`;
  };

  const processFile = async (file: File) => {
    setIsProcessing(true);
    try {
      const isPdf =
        file.type === 'application/pdf' ||
        file.type === 'application/x-pdf' ||
        file.name.toLowerCase().endsWith('.pdf');

      if (isPdf) {
        // Mantemos o PDF original para anexo no Google Drive e renderizamos páginas em JPEG leve e nítido para leitura automática (OCR)
        const [rawDataUrl, renderedPages] = await Promise.all([
          readFileAsDataUrl(file),
          renderPdfFileToImages(file, 2, 1280),
        ]);
        const pdfBase64 = normalizePdfDataUrl(rawDataUrl);
        setPreview(pdfBase64);
        setFileType('pdf');
        setIsProcessing(false);
        onFileSelect(pdfBase64, renderedPages.length > 0 ? renderedPages : [pdfBase64]);
        return;
      }

      // Para imagens: geramos uma versão compacta para envio à planilha e uma nítida (1280px) para leitura automática (OCR)
      const rawImageUrl = await readFileAsDataUrl(file);
      const img = new Image();
      img.onload = () => {
        const compressedBase64 = resizeImage(img, 1000, 0.55);
        const ocrBase64 = resizeImage(img, 1280, 0.78);
        setIsProcessing(false);
        if (compressedBase64) {
          setPreview(compressedBase64);
          setFileType('image');
          onFileSelect(compressedBase64, [ocrBase64 || compressedBase64]);
        }
      };
      img.onerror = () => {
        setIsProcessing(false);
        // Caso o navegador não consiga decodificar a imagem no canvas, ainda envia o arquivo original para tentativa no servidor
        if (rawImageUrl.startsWith('data:image/')) {
          setPreview(rawImageUrl);
          setFileType('image');
          onFileSelect(rawImageUrl, [rawImageUrl]);
        }
      };
      img.src = rawImageUrl;
    } catch (err) {
      console.error('Erro ao processar arquivo:', err);
      setIsProcessing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processFile(file);
      // Permite selecionar o mesmo arquivo novamente caso o usuário queira refazer a leitura
      e.target.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="space-y-0.5">
        <label className={`text-sm font-bold block ${hasError ? 'text-red-700' : 'text-slate-700'}`}>{label}</label>
        {hint && (
          <p className="text-[11px] font-bold text-blue-600 leading-snug">{hint}</p>
        )}
      </div>
      <div className="relative group">
        <input
          type="file"
          id={id}
          accept="image/jpeg,image/png,image/jpg,image/webp,application/pdf,.pdf"
          onChange={handleFileChange}
          className="hidden"
        />
        <label
          htmlFor={id}
          className={`flex flex-col items-center justify-center w-full h-32 border-2 border-dashed rounded-xl cursor-pointer transition-all
            ${isExtracting
              ? 'border-blue-400 bg-blue-50/90'
              : preview
                ? 'border-emerald-400 bg-emerald-50'
                : hasError
                  ? 'border-red-500 bg-red-50 hover:bg-red-100/70'
                  : 'border-slate-300 bg-slate-50 hover:bg-slate-100 hover:border-blue-400'}
            ${isProcessing || isExtracting ? 'cursor-wait' : ''}`}
        >
          {isProcessing ? (
            <div className="flex flex-col items-center">
              <i className="fas fa-circle-notch fa-spin text-blue-500 text-2xl mb-2"></i>
              <span className="text-slate-500 text-xs font-bold uppercase tracking-tighter">{t.compUploadProcessing}</span>
            </div>
          ) : isExtracting ? (
            <div className="flex flex-col items-center text-center px-4">
              <i className="fas fa-wand-magic-sparkles fa-bounce text-blue-600 text-2xl mb-2"></i>
              <span className="text-blue-700 text-xs font-black uppercase tracking-tight">{t.docAutoExtractLoading}</span>
              <span className="text-blue-500 text-[10px] font-bold mt-0.5">{t.docAutoExtractLoadingSub}</span>
            </div>
          ) : preview ? (
            <div className="flex flex-col items-center gap-1">
              <i className={`fas ${fileType === 'pdf' ? 'fa-file-pdf text-red-500' : 'fa-check-circle text-emerald-500'} text-2xl`}></i>
              <span className={`${fileType === 'pdf' ? 'text-red-700' : 'text-emerald-700'} font-black text-[10px] uppercase`}>
                {fileType === 'pdf' ? t.compUploadPdfAttached : t.compUploadImageReady}
              </span>
              <span className="text-[10px] font-bold text-slate-400">{t.docAutoExtractChange}</span>
            </div>
          ) : (
            <div className="text-center p-4">
              <i className={`fas fa-file-upload text-3xl mb-2 ${hasError ? 'text-red-400' : 'text-slate-400'}`}></i>
              <p className={`text-[10px] font-bold uppercase ${hasError ? 'text-red-600' : 'text-slate-500'}`}>{t.compUploadAllowedTypes}</p>
            </div>
          )}
        </label>
      </div>

      {extractFeedback && !isExtracting && (
        <div
          className={`px-3 py-2 rounded-xl text-[11px] font-bold flex items-start gap-2 animate-in fade-in duration-200 ${
            extractFeedback.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : extractFeedback.type === 'warning'
                ? 'bg-amber-50 border border-amber-200 text-amber-800'
                : 'bg-red-50 border border-red-200 text-red-700'
          }`}
        >
          <i
            className={`fas mt-0.5 ${
              extractFeedback.type === 'success'
                ? 'fa-wand-magic-sparkles text-emerald-600'
                : extractFeedback.type === 'warning'
                  ? 'fa-info-circle text-amber-600'
                  : 'fa-exclamation-triangle text-red-500'
            }`}
          ></i>
          <span>{extractFeedback.message}</span>
        </div>
      )}
    </div>
  );
};

export default FileUpload;
