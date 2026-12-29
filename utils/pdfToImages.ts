import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * Renderiza até `maxPages` páginas de um PDF em imagens JPEG nítidas
 * para leitura automática (OCR) rápida e sem estourar limites de tamanho.
 */
export async function renderPdfFileToImages(
  file: File,
  maxPages = 2,
  maxDimension = 1600
): Promise<string[]> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      useSystemFonts: true,
    });

    const pdf = await loadingTask.promise;
    const totalPages = Math.min(pdf.numPages, maxPages);
    const images: string[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const largestSide = Math.max(baseViewport.width, baseViewport.height) || 1;
        const scale = Math.min(3, Math.max(1.25, maxDimension / largestSide));
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));

        const ctx = canvas.getContext('2d');
        if (ctx) {
          // Fundo branco evita páginas transparentes virarem fundo preto no JPEG
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await page.render({
            canvas,
            canvasContext: ctx,
            viewport,
          }).promise;

          const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.85);
          if (jpegDataUrl && jpegDataUrl.startsWith('data:image/jpeg')) {
            images.push(jpegDataUrl);
          }
        }

        canvas.width = 0;
        canvas.height = 0;
      } finally {
        page.cleanup();
      }
    }

    await loadingTask.destroy();
    return images;
  } catch (err) {
    console.warn('Falha ao renderizar páginas do PDF no navegador; usando PDF original como fallback:', err);
    return [];
  }
}
