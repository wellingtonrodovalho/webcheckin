import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.NODE_ENV === 'production' ? Number(process.env.PORT) || 3000 : 3000;
const MAX_TOTAL_BASE64_LENGTH = 24 * 1024 * 1024;
const MAX_FILES_PER_REQUEST = 3;

let cachedAi: GoogleGenAI | null = null;
let cachedApiKey = '';

function getAiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  if (!cachedAi || cachedApiKey !== apiKey) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedAi;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

function formatCpf(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  return raw.trim();
}

function formatCep(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 8) {
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }
  return raw.trim();
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function extractTextFromInteraction(interaction: any): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }
  if (Array.isArray(interaction?.steps)) {
    const parts: string[] = [];
    for (const step of interaction.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const block of step.content) {
          if (block?.type === 'text' && typeof block.text === 'string') {
            parts.push(block.text);
          }
        }
      }
    }
    if (parts.length > 0) {
      return parts.join('').trim();
    }
  }
  return '';
}

function parseJsonSafe(rawText: string): Record<string, unknown> | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const obj = JSON.parse(cleaned);
    if (obj && typeof obj === 'object') return obj as Record<string, unknown>;
  } catch {
    // Tenta localizar o objeto JSON dentro do texto caso haja texto extra
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const obj = JSON.parse(match[0]);
        if (obj && typeof obj === 'object') return obj as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
  return null;
}

async function runWithRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      const status = err?.status || err?.code;
      const isRetryable = status === 429 || status === 503 || status === 500;
      if (!isRetryable || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 500 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

const DOCUMENT_EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    readable: {
      type: 'boolean',
      description: 'True if at least one identity field could be read clearly from the document.',
    },
    documentType: {
      type: 'string',
      description: 'Identified document type (e.g., RG, CNH, CIN, Passaporte, RNE, Outro).',
    },
    fullName: {
      type: 'string',
      description: 'Full name of the document holder exactly as printed. Empty string if not legible.',
    },
    cpf: {
      type: 'string',
      description: 'Brazilian CPF (11 digits, formatted 000.000.000-00) if present on the document. Empty string if absent.',
    },
    rg: {
      type: 'string',
      description: 'RG, Identity Document number (with issuing agency/state if shown), CIN unified number, or Passport/DNI number if foreign document. Empty string if absent.',
    },
    nationality: {
      type: 'string',
      description: 'Nationality if explicitly stated or evident (e.g. Brasileira). Empty string if unknown.',
    },
    addressStreet: {
      type: 'string',
      description: 'Street name and number if residential address is printed on the document. Empty string if not present.',
    },
    addressDistrict: {
      type: 'string',
      description: 'Neighborhood/district if residential address is printed on the document. Empty string if not present.',
    },
    addressCityState: {
      type: 'string',
      description: 'City and State (e.g., Goiânia - GO) if residential address is printed on the document. Do NOT use birthplace (naturalidade) as residential address.',
    },
    addressZipCode: {
      type: 'string',
      description: 'Postal code / CEP if printed on the document. Empty string if not present.',
    },
  },
  required: [
    'readable',
    'documentType',
    'fullName',
    'cpf',
    'rg',
    'nationality',
    'addressStreet',
    'addressDistrict',
    'addressCityState',
    'addressZipCode',
  ],
};

const EXTRACTION_SYSTEM_INSTRUCTION =
  'Você é um especialista em OCR e leitura de documentos de identificação (RG, CNH, CNH Digital, CIN/Nova Carteira de Identidade Nacional, Passaporte, RNE/CRNM e comprovantes) para check-in de hospedagem no Brasil. ' +
  'O usuário pode enviar uma ou mais páginas do mesmo documento (por exemplo, frente e verso). Combine as informações visíveis em todas as páginas fornecidas. ' +
  'Extraia APENAS os dados que estão claramente visíveis e legíveis. ' +
  'NUNCA invente, deduza ou complete números ou nomes ilegíveis; retorne string vazia ("") para qualquer campo ausente ou borrado. ' +
  'Na CNH brasileira (física ou digital), o campo "DOC. IDENTIDADE / ORG. EMISSOR / UF" corresponde ao RG e o campo "CPF" corresponde ao CPF (não confunda o número de registro da CNH com o RG ou CPF). ' +
  'Na CIN (Nova Carteira de Identidade Nacional), o CPF é o número único de registro nacional: preencha o campo cpf com o CPF formatado; se houver um RG estadual separado use-o no campo rg, caso contrário repita o número do CPF no campo rg. ' +
  'Em passaportes ou documentos estrangeiros sem CPF brasileiro, coloque o número do passaporte/DNI em rg e deixe cpf vazio. ' +
  'NÃO preencha endereço residencial com "Naturalidade" ou "Local de Nascimento"; preencha campos de endereço apenas se houver um endereço residencial explícito no documento.';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (err?.type === 'entity.too.large' || err?.status === 413) {
      return res.status(413).json({
        error: 'O arquivo enviado é muito grande para leitura automática. Envie uma imagem ou PDF menor.',
      });
    }
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({
        error: 'Requisição inválida ao enviar o documento.',
      });
    }
    return next(err);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, hasGeminiKey: Boolean((process.env.GEMINI_API_KEY || '').trim()) });
  });

  app.post('/api/extract-document', async (req, res) => {
    try {
      const ai = getAiClient();
      if (!ai) {
        return res.status(503).json({
          error: 'Chave da API Gemini não configurada no servidor (Settings > Secrets).',
          code: 'API_KEY_MISSING',
        });
      }

      const rawList: unknown[] = Array.isArray(req.body?.files)
        ? req.body.files
        : typeof req.body?.fileDataUrl === 'string'
          ? [req.body.fileDataUrl]
          : [];

      const fileUrls = rawList
        .filter((item): item is string => typeof item === 'string' && item.startsWith('data:'))
        .slice(0, MAX_FILES_PER_REQUEST);

      if (fileUrls.length === 0) {
        return res.status(400).json({ error: 'Arquivo inválido. Envie uma imagem ou PDF válido.' });
      }

      const totalLength = fileUrls.reduce((acc, s) => acc + s.length, 0);
      if (totalLength > MAX_TOTAL_BASE64_LENGTH) {
        return res.status(413).json({ error: 'Arquivo muito grande para leitura automática.' });
      }

      const mediaBlocks: Array<
        | { type: 'document'; mime_type: string; data: string }
        | { type: 'image'; mime_type: string; data: string }
      > = [];

      for (const fileDataUrl of fileUrls) {
        const match = fileDataUrl.match(/^data:([^;,]+)(?:;[^,]*)*;base64,(.+)$/i);
        if (!match) {
          return res.status(400).json({ error: 'Formato de arquivo não suportado.' });
        }

        let mimeType = match[1].toLowerCase().trim();
        const base64Data = match[2].replace(/\s+/g, '');

        if (mimeType === 'application/x-pdf') {
          mimeType = 'application/pdf';
        } else if (mimeType === 'image/jpg') {
          mimeType = 'image/jpeg';
        }

        if (!ALLOWED_MIME_TYPES.has(mimeType)) {
          return res.status(400).json({
            error: 'Tipo de arquivo não suportado. Use JPEG, PNG, WEBP ou PDF.',
          });
        }

        if (mimeType === 'application/pdf') {
          mediaBlocks.push({ type: 'document', mime_type: 'application/pdf', data: base64Data });
        } else {
          mediaBlocks.push({ type: 'image', mime_type: mimeType, data: base64Data });
        }
      }

      const callExtraction = async (useSchema: boolean) =>
        runWithRetry(() =>
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            system_instruction: EXTRACTION_SYSTEM_INSTRUCTION,
            input: [
              ...mediaBlocks,
              {
                type: 'text',
                text: useSchema
                  ? 'Analise o documento de identificação fornecido e extraia os dados do titular no formato JSON especificado.'
                  : 'Analise o documento de identificação fornecido e responda APENAS com um objeto JSON contendo as chaves: readable (boolean), documentType, fullName, cpf, rg, nationality, addressStreet, addressDistrict, addressCityState, addressZipCode (strings; use "" se ausente).',
              },
            ],
            generation_config: {
              thinking_level: 'minimal',
            },
            response_format: useSchema
              ? {
                  type: 'text',
                  mime_type: 'application/json',
                  schema: DOCUMENT_EXTRACTION_SCHEMA,
                }
              : {
                  type: 'text',
                  mime_type: 'application/json',
                },
            store: false,
          })
        );

      let parsed: Record<string, unknown> | null = null;
      try {
        const interaction = await callExtraction(true);
        const rawText = extractTextFromInteraction(interaction);
        parsed = rawText ? parseJsonSafe(rawText) : null;
      } catch (firstErr) {
        console.warn('Primeira tentativa com schema falhou, tentando JSON flexível:', firstErr);
      }

      if (!parsed) {
        const fallbackInteraction = await callExtraction(false);
        const fallbackText = extractTextFromInteraction(fallbackInteraction);
        parsed = fallbackText ? parseJsonSafe(fallbackText) : null;
      }

      if (!parsed) {
        return res.status(200).json({
          readable: false,
          documentType: '',
          fullName: '',
          cpf: '',
          rg: '',
          nationality: '',
          addressStreet: '',
          addressDistrict: '',
          addressCityState: '',
          addressZipCode: '',
        });
      }

      const extracted = {
        readable: Boolean(parsed.readable),
        documentType: cleanString(parsed.documentType),
        fullName: cleanString(parsed.fullName),
        cpf: formatCpf(cleanString(parsed.cpf)),
        rg: cleanString(parsed.rg),
        nationality: cleanString(parsed.nationality),
        addressStreet: cleanString(parsed.addressStreet),
        addressDistrict: cleanString(parsed.addressDistrict),
        addressCityState: cleanString(parsed.addressCityState),
        addressZipCode: formatCep(cleanString(parsed.addressZipCode)),
      };

      const hasAnyData = Boolean(
        extracted.fullName ||
          extracted.cpf ||
          extracted.rg ||
          extracted.addressStreet ||
          extracted.addressZipCode
      );

      return res.json({
        ...extracted,
        readable: hasAnyData,
      });
    } catch (err: any) {
      console.error('Erro na extração de documento via Gemini:', err);
      const status = err?.status || err?.code;
      if (status === 403 || status === 401) {
        return res.status(502).json({
          error: 'Chave da API Gemini sem permissão ou inválida. Verifique em Settings > Secrets.',
        });
      }
      if (status === 400) {
        return res.status(400).json({
          error: 'Não foi possível processar este arquivo. Tente enviar uma foto nítida ou outro PDF.',
        });
      }
      if (status === 429) {
        return res.status(429).json({
          error: 'Limite temporário de leitura atingido. Aguarde alguns segundos ou preencha os campos manualmente.',
        });
      }
      return res.status(500).json({
        error: 'Não foi possível extrair os dados automaticamente. Você pode preencher os campos manualmente.',
      });
    }
  });

  app.post('/api/generate-contract', async (req, res) => {
    try {
      const ai = getAiClient();
      if (!ai) {
        return res.status(503).json({ error: 'Chave da API Gemini não configurada no servidor.' });
      }

      const { prompt } = req.body ?? {};
      if (typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Prompt do contrato inválido.' });
      }

      const interaction = await runWithRetry(() =>
        ai.interactions.create({
          model: 'gemini-helium',
          input: prompt,
          store: false,
        })
      );

      const text = extractTextFromInteraction(interaction);
      if (!text) {
        return res.status(502).json({ error: 'Resposta da API vazia.' });
      }

      return res.json({ contractText: text.replace(/[*#_\[\]]/g, '').trim() });
    } catch (err) {
      console.error('Erro na geração do contrato via Gemini:', err);
      return res.status(500).json({ error: 'Erro na comunicação com a IA.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
