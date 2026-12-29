import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_BASE64_LENGTH = 15 * 1024 * 1024; // ~11MB raw file

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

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
      const delayMs = 600 * Math.pow(2, attempt);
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
      description: 'RG, Identity Document number (with issuing agency/state if shown), or Passport/DNI number if foreign document. Empty string if absent.',
    },
    nationality: {
      type: 'string',
      description: 'Nationality if explicitly stated or evident (e.g. Brasileira). Empty string if unknown.',
    },
    addressStreet: {
      type: 'string',
      description: 'Street name and number if printed on the document. Empty string if not present.',
    },
    addressDistrict: {
      type: 'string',
      description: 'Neighborhood/district if printed on the document. Empty string if not present.',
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/extract-document', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error: 'Chave da API Gemini não configurada no servidor.',
          code: 'API_KEY_MISSING',
        });
      }

      const { fileDataUrl } = req.body ?? {};
      if (typeof fileDataUrl !== 'string' || !fileDataUrl.startsWith('data:')) {
        return res.status(400).json({ error: 'Arquivo inválido. Envie uma imagem ou PDF válido.' });
      }

      if (fileDataUrl.length > MAX_BASE64_LENGTH) {
        return res.status(413).json({ error: 'Arquivo muito grande para leitura automática.' });
      }

      const match = fileDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!match) {
        return res.status(400).json({ error: 'Formato de arquivo não suportado.' });
      }

      let mimeType = match[1].toLowerCase().trim();
      const base64Data = match[2];

      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        return res.status(400).json({
          error: 'Tipo de arquivo não suportado. Use JPEG, PNG, WEBP ou PDF.',
        });
      }

      if (mimeType === 'image/jpg') {
        mimeType = 'image/jpeg';
      }

      const mediaBlock =
        mimeType === 'application/pdf'
          ? { type: 'document' as const, mime_type: 'application/pdf', data: base64Data }
          : { type: 'image' as const, mime_type: mimeType, data: base64Data };

      const interaction = await runWithRetry(() =>
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction:
            'Você é um especialista em OCR e leitura de documentos de identificação (RG, CNH, CIN/Nova Carteira de Identidade, Passaporte, RNE/CRNM e comprovantes) para check-in de hospedagem no Brasil. ' +
            'Extraia APENAS os dados que estão claramente visíveis e legíveis no documento fornecido. ' +
            'NUNCA invente, deduza ou complete números ou nomes ilegíveis; retorne string vazia ("") para qualquer campo ausente ou borrado. ' +
            'Na CNH brasileira, o campo "DOC. IDENTIDADE / ORG. EMISSOR / UF" corresponde ao RG e o campo "CPF" corresponde ao CPF (não confunda o número de registro da CNH com o RG ou CPF). ' +
            'Na CIN (Nova Carteira de Identidade Nacional), coloque o número no campo cpf; se houver número de RG separado coloque em rg, caso contrário deixe rg vazio. ' +
            'Em passaportes ou documentos estrangeiros sem CPF brasileiro, coloque o número do passaporte/DNI em rg e deixe cpf vazio. ' +
            'NÃO preencha endereço residencial com "Naturalidade" ou "Local de Nascimento"; preencha campos de endereço apenas se houver um endereço residencial explícito no documento.',
          input: [
            mediaBlock,
            {
              type: 'text',
              text: 'Analise este documento de identificação e extraia os dados do titular no formato JSON especificado.',
            },
          ],
          generation_config: {
            thinking_level: 'low',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: DOCUMENT_EXTRACTION_SCHEMA,
          },
          store: false,
        })
      );

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(502).json({ error: 'Não foi possível ler o documento automaticamente.' });
      }

      const parsed = JSON.parse(rawText);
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
        readable: extracted.readable && hasAnyData,
      });
    } catch (err: any) {
      console.error('Erro na extração de documento via Gemini:', err);
      const status = err?.status || err?.code;
      if (status === 403 || status === 400) {
        return res.status(502).json({
          error: 'Não foi possível autenticar a leitura automática. Verifique a chave de API nas configurações.',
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
      if (!process.env.GEMINI_API_KEY) {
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

      const text = interaction.output_text?.trim();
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
