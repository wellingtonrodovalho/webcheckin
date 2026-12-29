import { GoogleGenAI } from '@google/genai';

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

export default async function handler(req: any, res: any) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    return res.status(200).json({ ok: true });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  try {
    const apiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      process.env.API_KEY ||
      ''
    ).trim();
    if (!apiKey) {
      return res.status(503).json({ error: 'Chave GEMINI_API_KEY não configurada nas variáveis de ambiente da Vercel.' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
    const prompt = body?.prompt;
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: 'Prompt do contrato inválido.' });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      store: false,
    });

    const text = extractTextFromInteraction(interaction);
    if (!text) {
      return res.status(502).json({ error: 'Resposta da API vazia.' });
    }

    return res.status(200).json({ contractText: text.replace(/[*#_\[\]]/g, '').trim() });
  } catch (err) {
    console.error('Erro na geração do contrato via Gemini:', err);
    return res.status(500).json({ error: 'Erro na comunicação com a IA.' });
  }
}
