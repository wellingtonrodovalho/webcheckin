import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout: ${label}`)), ms);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

/**
 * Renderiza até `maxPages` páginas de um PDF em imagens JPEG leves e nítidas
 * para leitura automática (OCR) rápida e compatível com todos os proxies e navegadores.
 */
export async function renderPdfFileToImages(
  file: File,
  maxPages = 2,
  maxDimension = 1280
): Promise<string[]> {
  let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      useSystemFonts: true,
      disableRange: true,
      disableStream: true,
    });

    const pdf = await withTimeout(loadingTask.promise, 6000, 'pdf-load');
    const totalPages = Math.min(pdf.numPages, maxPages);
    const images: string[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await withTimeout(pdf.getPage(pageNum), 4000, `pdf-page-${pageNum}`);
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const largestSide = Math.max(baseViewport.width, baseViewport.height) || 1;
        const scale = Math.min(2.5, Math.max(1.2, maxDimension / largestSide));
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await withTimeout(
            page.render({
              canvas,
              canvasContext: ctx,
              viewport,
            }).promise,
            6000,
            `pdf-render-${pageNum}`
          );

          const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.78);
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
    try {
      await loadingTask?.destroy();
    } catch {
      // ignora erro de limpeza
    }
    return [];
  }
}
