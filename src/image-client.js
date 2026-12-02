import fs from 'node:fs/promises';
import path from 'node:path';

export const ASPECT_DIMENSIONS = {
  '1:1': { width: 1080, height: 1080, label: '1:1 Square (1080×1080)' },
  '4:5': { width: 1080, height: 1350, label: '4:5 Portrait (1080×1350)' },
  '9:16': { width: 1080, height: 1920, label: '9:16 Story / Reel (1080×1920)' },
  '16:9': { width: 1200, height: 675, label: '16:9 Landscape (1200×675)' }
};

export function estimateGeminiImageCostUsd(referenceCount = 1) {
  const outputCost = (1290 * 30) / 1_000_000;
  const inputTokens = 400 + Math.max(0, Number(referenceCount) || 0) * 1120;
  const inputCost = (inputTokens * 0.3) / 1_000_000;
  return Number((outputCost + inputCost).toFixed(5));
}

function detectMimeFromBuffer(buf, fallbackPath = '') {
  if (buf && buf.length >= 12) {
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      return 'image/webp';
    }
  }
  const ext = path.extname(fallbackPath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

const STYLE_PROMPTS = {
  editorial_minimal: 'Modern Scandinavian minimalist editorial studio photography, soft natural daylight, neutral stone surfaces, generous negative space.',
  warm_organic: 'Warm organic botanical lifestyle mood, soft morning sunlight shadows, natural linen textures, calm comforting lighting.',
  studio_clean: 'High-end clean e-commerce product hero photography on crisp architectural matte stone surface, subtle shadow, sharp details.',
  bold_contrast: 'Modern luxury editorial look on deep navy and warm stone backdrop, dramatic soft key light, high contrast.',
  custom_chat: 'Follow the exact visual direction and atmosphere described in the user Chat Instructions below.'
};

/**
 * Generates a custom visual via Gemini Image using multi-image references and exact aspect ratio,
 * OR returns the local reference/product asset at $0.
 */
export async function generateOrSelectSceneVisual({
  imageMode = 'product_only',
  imageModel = null,
  aspectRatio = '4:5',
  stylePreset = 'editorial_minimal',
  chatInstructions = '',
  selectedProducts = [],
  brandTruth = null,
  referenceImagePaths = [],
  outDir,
  env = process.env
}) {
  const cleanRefs = (referenceImagePaths || []).filter(Boolean);
  const fallbackLocal = cleanRefs[0] || null;
  const validRatio = ASPECT_DIMENSIONS[aspectRatio] ? aspectRatio : '4:5';

  if (imageMode !== 'gemini_image' || !env.GEMINI_API_KEY) {
    return {
      generatedByAi: false,
      sceneImagePath: fallbackLocal,
      costUsd: 0,
      provider: 'local-studio',
      model: imageMode === 'gemini_image' ? 'fallback-no-api-key' : 'local-0usd'
    };
  }

  const model = imageModel || env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';
  const parts = [];
  const usedRefs = cleanRefs.slice(0, 4);

  for (const refPath of usedRefs) {
    try {
      const buf = await fs.readFile(refPath);
      parts.push({
        inlineData: {
          mimeType: detectMimeFromBuffer(buf, refPath),
          data: buf.toString('base64')
        }
      });
    } catch {
      // Skip unreadable file cleanly
    }
  }

  const brandName = brandTruth?.brandName || 'Brand';
  const origin = brandTruth?.origin || '';
  const paletteDesc = JSON.stringify(brandTruth?.visualSystem?.colorPalette || {});
  const artDirs = brandTruth?.visualSystem?.photographyArtDirection || [];
  const productList = selectedProducts.map(p => `${p.title} (${p.price} ${p.currency || 'USD'})`).join(', ') || brandName;

  const promptText = [
    `Create a bespoke editorial marketing photograph for ${brandName}${origin ? ` (${origin})` : ''}.`,
    `Brand Visual Identity Palette: ${paletteDesc}.`,
    artDirs.length ? `Photography Art Direction: ${artDirs.join(' | ')}` : '',
    `Featured Product(s): ${productList}. Keep exact bottle/packaging shape, colors, and label faithful to the provided reference image(s).`,
    `Visual Style: ${STYLE_PROMPTS[stylePreset] || STYLE_PROMPTS.editorial_minimal}`,
    chatInstructions ? `User Chat Instructions: ${chatInstructions}` : '',
    `Frame cleanly for ${validRatio} aspect ratio. Do not invent garbled text or watermarks unless explicitly requested.`
  ]
    .filter(Boolean)
    .join('\n');

  parts.push({ text: promptText });

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: { aspectRatio: validRatio }
      }
    })
  });

  if (!res.ok) {
    const rawErr = await res.text();
    if (res.status === 429 && rawErr.includes('free_tier')) {
      const err = new Error(
        `Gemini Image requires Google Cloud Billing enabled on this API key (Free-Tier limit = 0 for ${model}). Link billing in Google AI Studio or switch to "Local Studio ($0)".`
      );
      err.statusCode = 402;
      err.code = 'IMAGE_BILLING_REQUIRED';
      throw err;
    }
    throw new Error(`Gemini Image HTTP ${res.status}: ${rawErr}`);
  }

  const data = await res.json();
  const candidateParts = data.candidates?.[0]?.content?.parts || [];
  const imgPart = candidateParts.find(p => p.inlineData?.data);
  if (!imgPart) {
    throw new Error('Gemini Image returned no image part.');
  }

  await fs.mkdir(outDir, { recursive: true });
  const mime = imgPart.inlineData.mimeType || 'image/png';
  const ext = mime.includes('jpeg') ? '.jpg' : '.png';
  const outPath = path.join(outDir, `ai-scene-${Date.now()}${ext}`);
  await fs.writeFile(outPath, Buffer.from(imgPart.inlineData.data, 'base64'));

  return {
    generatedByAi: true,
    sceneImagePath: outPath,
    costUsd: estimateGeminiImageCostUsd(usedRefs.length),
    provider: 'gemini-image',
    model
  };
}
