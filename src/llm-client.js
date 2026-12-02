import { estimateLlmCostUsd } from './cost-guard.js';
import { ASPECT_DIMENSIONS } from './image-client.js';

export const VISUAL_STYLES = {
  editorial_minimal: {
    label: 'Editorial Minimal',
    instruction: 'Modern, clean, airy, editorial confidence with generous whitespace and refined typography.'
  },
  warm_organic: {
    label: 'Warm & Organic',
    instruction: 'Warm, calm, comforting tone with natural softness and organic warmth.'
  },
  studio_clean: {
    label: 'Studio Clean',
    instruction: 'Crisp architectural layout on neutral studio canvas with sharp product hierarchy.'
  },
  bold_contrast: {
    label: 'Bold Contrast',
    instruction: 'High-contrast dark editorial backdrop paired with clean bright typography.'
  },
  custom_chat: {
    label: 'Custom (from Chat Instructions)',
    instruction: 'Invent a completely bespoke composition tailored strictly to the user Chat Instructions.'
  }
};

export const OUTPUT_FORMATS = {
  visual_post: { label: 'Instagram Post', defaultRatio: '4:5' },
  visual_story: { label: 'Instagram Story', defaultRatio: '9:16' },
  carousel: { label: 'IG Carousel', defaultRatio: '4:5' },
  reel: { label: 'Motion Reel (MP4)', defaultRatio: '9:16' },
  blog_article: { label: 'Blog Article', defaultRatio: '16:9' },
  email: { label: 'Email Copy', defaultRatio: '16:9' }
};

function slugify(str) {
  return String(str || 'brand-post')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'brand-post';
}

function resolveProducts(selectedProducts, fallbackCatalog) {
  if (Array.isArray(selectedProducts) && selectedProducts.length > 0) return selectedProducts;
  if (Array.isArray(fallbackCatalog) && fallbackCatalog.length > 0) return [fallbackCatalog[0]];
  return [
    {
      handle: 'sample-product',
      title: 'Signature Everyday Product',
      url: 'https://example.com/products/sample-product',
      price: '29.00',
      currency: 'USD',
      descriptionText: 'Minimalist daily essential crafted in small batches.'
    }
  ];
}

export function buildOfflineCreation({
  chatInstructions = '',
  keywords = [],
  formats = ['visual_post'],
  aspectRatio = '4:5',
  stylePreset = 'editorial_minimal',
  slideCount = 4,
  selectedProducts = [],
  brandTruth = {},
  productsCatalog = []
}) {
  const prods = resolveProducts(selectedProducts, productsCatalog);
  const primary = prods[0];
  const brandName = brandTruth?.brandName || 'Brand Studio';
  const currencySym = (primary.currency || brandTruth?.businessFacts?.currency) === 'EUR' ? '€' : '$';
  const promptLead = String(chatInstructions || '').trim() || primary.title;
  const shortHeadline = promptLead.length > 52 ? `${primary.title}` : promptLead;
  const kwList = (keywords || []).map(k => String(k).trim()).filter(Boolean);
  const kwTags = kwList.map(k => `#${slugify(k).replace(/-/g, '')}`).join(' ');
  const activeFormats = new Set(Array.isArray(formats) && formats.length ? formats : ['visual_post']);
  const count = Math.min(7, Math.max(3, Number(slideCount) || 4));
  const styleLabel = VISUAL_STYLES[stylePreset]?.label || stylePreset;
  const outputs = {};

  if (activeFormats.has('visual_post')) {
    outputs.visual_post = {
      headline: shortHeadline,
      subline: `${primary.title} · ${currencySym}${primary.price}`,
      badge: styleLabel,
      caption: `${promptLead}\n\n${prods.map(p => `${p.title} (${currencySym}${p.price})`).join(' · ')}\n\n${kwTags}`.trim()
    };
  }
  if (activeFormats.has('visual_story')) {
    outputs.visual_story = {
      frames: [
        { kicker: styleLabel.toUpperCase(), headline: shortHeadline, body: (primary.descriptionText || '').slice(0, 110), stickerLabel: primary.url },
        { kicker: brandName.toUpperCase(), headline: primary.title, body: `${currencySym}${primary.price}`, stickerLabel: 'Link Sticker' }
      ]
    };
  }
  if (activeFormats.has('carousel')) {
    outputs.carousel = {
      caption: `${promptLead}\n\n${prods.map(p => `${p.title} (${currencySym}${p.price})`).join(' & ')}\n\n${kwTags}`.trim(),
      slides: Array.from({ length: count }, (_, idx) => {
        if (idx === 0) return { tag: styleLabel, headline: shortHeadline, body: primary.title };
        if (idx === count - 1) return { tag: 'SHOP NOW', headline: `${currencySym}${primary.price}`, body: `Explore ${primary.title}` };
        if (idx === 1) return { tag: 'HIGHLIGHTS', headline: 'Crafted with Care', body: (primary.descriptionText || '').slice(0, 125) };
        return { tag: 'DETAILS', headline: primary.title, body: 'Minimalist formula, honest ingredients.' };
      })
    };
  }
  if (activeFormats.has('reel')) {
    outputs.reel = {
      durationSec: 14,
      hook: shortHeadline,
      caption: `${promptLead} — ${primary.title}`.trim(),
      scenes: [
        { seconds: 3.5, tag: 'HOOK', onScreenText: shortHeadline, voiceover: promptLead.slice(0, 80) },
        { seconds: 3.5, tag: 'VALUE', onScreenText: 'Minimalist & Clean', voiceover: (primary.descriptionText || '').slice(0, 90) },
        { seconds: 3.5, tag: 'PRODUCT', onScreenText: `${primary.title} · ${currencySym}${primary.price}`, voiceover: `Discover ${primary.title}.` },
        { seconds: 3.5, tag: 'CTA', onScreenText: brandName, voiceover: 'Learn more online.' }
      ]
    };
  }
  if (activeFormats.has('blog_article')) {
    outputs.blog_article = {
      title: shortHeadline,
      handle: slugify(promptLead),
      seoTitle: `${shortHeadline} | ${brandName}`,
      metaDescription: `${promptLead} — ${primary.title}`.slice(0, 158),
      excerpt: `${promptLead} · ${brandName}`,
      htmlBody: `<p><strong>${shortHeadline}</strong></p><p>${promptLead}</p><h2>${primary.title}</h2><p>${primary.descriptionText}</p><h2>Frequently Asked Questions</h2><h3>What is ${primary.title}?</h3><p>${primary.descriptionText} (${currencySym}${primary.price}).</p><p><strong>Sources</strong></p><ul><li><a href="${primary.url}">${primary.title}</a></li></ul>`
    };
  }
  if (activeFormats.has('email')) {
    outputs.email = {
      subject: `${shortHeadline} · ${brandName}`,
      preheader: `${primary.title} (${currencySym}${primary.price})`,
      headline: shortHeadline,
      bodyHtml: `<p>Hi there,</p><p>${promptLead}</p>`,
      ctaText: `Shop ${primary.title}`,
      ctaUrl: primary.url
    };
  }

  return {
    outputs,
    aspectRatio,
    usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, provider: 'offline', model: 'studio-offline-v1' }
  };
}

function buildCreativeDirectorSystemPrompt(brandTruth, selectedProducts, productsCatalog, { aspectRatio, stylePreset }) {
  const dim = ASPECT_DIMENSIONS[aspectRatio] || ASPECT_DIMENSIONS['4:5'];
  const forbidden = (brandTruth?.forbiddenComplianceTerms || []).map(c => c.term).join(', ');
  const vs = brandTruth?.visualSystem || {};
  const story = brandTruth?.brandStory || {};
  const biz = brandTruth?.businessFacts || {};
  const brandName = brandTruth?.brandName || 'Brand';

  const fullCatalogMap = (productsCatalog || []).map(p => ({
    handle: p.handle,
    title: p.title,
    price: p.price,
    currency: p.currency,
    isSet: p.isSet,
    audience: p.audience,
    includedHandles: p.includedHandles,
    url: p.url
  }));

  const focusedDetails = selectedProducts.map(p => ({
    handle: p.handle,
    title: p.title,
    url: p.url,
    price: p.price,
    currency: p.currency,
    audience: p.audience,
    isSet: p.isSet,
    includedHandles: p.includedHandles,
    description: p.descriptionText
  }));

  return [
    `You are Brand Director, Visual Designer & Copywriter for ${brandName} (${brandTruth?.origin || ''}).`,
    `BRAND IDENTITY & TARGET AUDIENCE:`,
    `- Ethos: ${story.coreEthos || ''}`,
    `- Signatures: ${(story.signatures || []).join(' | ')}`,
    `- Audience: ${(story.targetAudience || []).join(' | ')}`,
    `- Business Facts: ${biz.shippingRule || ''} Certifications: ${(biz.certifications || []).join(', ')}.`,
    ``,
    `FULL PRODUCT CATALOG (all products & bundles for accurate facts and bundle composition):`,
    JSON.stringify(fullCatalogMap),
    ``,
    `SELECTED FOCUS PRODUCT(S):`,
    JSON.stringify(focusedDetails),
    ``,
    `STRICTLY FORBIDDEN COMPLIANCE TERMS: ${forbidden}`,
    `LANGUAGE RULE: Match the language used in the user's Chat Instructions (default: ${brandTruth?.language || 'en'}).`,
    ``,
    `BRAND VISUAL IDENTITY SYSTEM:`,
    `- Palette: ${JSON.stringify(vs.colorPalette || brandTruth?.visualTokens || {})}`,
    `- Typography signature: Use "fontFamily":"Epilogue" (Bold 700, tight letterSpacing "-0.02em") for bold headings and pair emotional accent phrases with "fontFamily":"Instrument Serif","fontStyle":"italic" on a separate line/span. Body copy in "Epilogue" or "Poppins".`,
    `- Geometry: Sharp 0px edges on product image frames; 24px–26px rounded pill CTA buttons; 9999px badges.`,
    `- Exact Canvas Size: ${dim.width}px × ${dim.height}px. Style direction: ${VISUAL_STYLES[stylePreset]?.instruction || stylePreset}.`,
    `- Satori Flexbox Rules: Every div with element children MUST include "display":"flex" and "flexDirection":"column" or "row". NO CSS Grid.`,
    `- Image Placeholders: "{{HERO_IMAGE}}" (focus/reference image), "{{LOGO}}" (brand wordmark if available), or product-specific "{{PRODUCT_IMAGE:<handle>}}". All <img> tags require "objectFit":"contain" and explicit px dimensions.`,
    `- NO FIXED TEMPLATE: Design a bespoke, varied "layoutVnode" tree inside "props" (or sibling children) matching the exact per-slide/per-format user request.`,
    `- Respond strictly as valid JSON with no markdown fences.`
  ].join('\n');
}

function extractJsonObject(rawText) {
  const text = String(rawText || '').trim();
  const stripped = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  return JSON.parse(stripped);
}

async function callProviderJson({ provider, model, apiKey, systemPrompt, userPrompt }) {
  if (provider === 'gemini') {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.75 }
      })
    });
    if (!res.ok) throw new Error(`Gemini API HTTP ${res.status}: ${await res.text()}`);
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    const meta = data.usageMetadata || {};
    const inTok = meta.promptTokenCount || 2000;
    const outTok = meta.candidatesTokenCount || 3500;
    return { json: extractJsonObject(text), inputTokens: inTok, outputTokens: outTok, costUsd: estimateLlmCostUsd('gemini', model, inTok, outTok) };
  }

  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.75,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }]
      })
    });
    if (!res.ok) throw new Error(`OpenAI API HTTP ${res.status}: ${await res.text()}`);
    const data = await res.json();
    const inTok = data.usage?.prompt_tokens || 2000;
    const outTok = data.usage?.completion_tokens || 3500;
    return { json: extractJsonObject(data.choices?.[0]?.message?.content), inputTokens: inTok, outputTokens: outTok, costUsd: estimateLlmCostUsd('openai', model, inTok, outTok) };
  }

  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 4096, system: systemPrompt, messages: [{ role: 'user', content: userPrompt }] })
    });
    if (!res.ok) throw new Error(`Anthropic API HTTP ${res.status}: ${await res.text()}`);
    const data = await res.json();
    const inTok = data.usage?.input_tokens || 2000;
    const outTok = data.usage?.output_tokens || 3500;
    return { json: extractJsonObject(data.content?.[0]?.text), inputTokens: inTok, outputTokens: outTok, costUsd: estimateLlmCostUsd('anthropic', model, inTok, outTok) };
  }

  throw new Error(`Unknown LLM Provider: ${provider}`);
}

function getProviderCreds(env, mode, modelOverride = null) {
  const configuredProvider = (env.LLM_PROVIDER || '').toLowerCase();
  const useOffline =
    mode === 'offline' ||
    !configuredProvider ||
    configuredProvider === 'offline' ||
    (configuredProvider === 'gemini' && !env.GEMINI_API_KEY) ||
    (configuredProvider === 'openai' && !env.OPENAI_API_KEY) ||
    (configuredProvider === 'anthropic' && !env.ANTHROPIC_API_KEY);

  if (useOffline) return { useOffline: true };
  const keyMap = { gemini: env.GEMINI_API_KEY, openai: env.OPENAI_API_KEY, anthropic: env.ANTHROPIC_API_KEY };
  const defaultModelMap = { gemini: 'gemini-3.5-flash-lite', openai: 'gpt-4o-mini', anthropic: 'claude-3-5-haiku-latest' };
  return {
    useOffline: false,
    provider: configuredProvider,
    model: modelOverride || env.LLM_MODEL || defaultModelMap[configuredProvider],
    apiKey: keyMap[configuredProvider]
  };
}

export async function generateCreationContent({
  chatInstructions = '',
  keywords = [],
  formats = ['visual_post'],
  aspectRatio = '4:5',
  stylePreset = 'editorial_minimal',
  slideCount = 4,
  selectedProducts = [],
  brandTruth,
  productsCatalog = [],
  mode = 'auto',
  llmModel = null,
  formatOnly = null,
  env = process.env
}) {
  const creds = getProviderCreds(env, mode, llmModel);
  const targetFormats = formatOnly ? [formatOnly] : (formats?.length ? formats : ['visual_post']);

  if (creds.useOffline) {
    const res = buildOfflineCreation({
      chatInstructions,
      keywords,
      formats: targetFormats,
      aspectRatio,
      stylePreset,
      slideCount,
      selectedProducts,
      brandTruth,
      productsCatalog
    });
    if (formatOnly) {
      return { formatData: res.outputs[formatOnly], usage: { ...res.usage, model: 'studio-partial-v1' } };
    }
    return res;
  }

  const prods = resolveProducts(selectedProducts, productsCatalog);
  const systemPrompt = buildCreativeDirectorSystemPrompt(brandTruth, prods, productsCatalog, { aspectRatio, stylePreset });
  const kwText = (keywords || []).length ? keywords.join(', ') : 'optional';

  const schemaHints = {
    visual_post: `"visual_post": { "headline", "subline", "badge", "caption", "layoutVnode": { "type": "div", "props": { "style": {...}, "children": [...] } } }`,
    visual_story: `"visual_story": { "frames": [2 story frames with {"kicker", "headline", "body", "stickerLabel", "layoutVnode": {...}}] }`,
    carousel: `"carousel": { "caption", "slides": [exactly ${Number(slideCount) || 4} distinct slides with {"tag", "headline", "body", "layoutVnode": {...}}] }`,
    reel: `"reel": { "durationSec", "hook", "caption", "scenes": [3-4 scenes with {"seconds", "tag", "onScreenText", "voiceover", "layoutVnode": {...}}] }`,
    blog_article: `"blog_article": { "title", "handle", "seoTitle", "metaDescription", "excerpt", "htmlBody", "coverLayoutVnode": {...} }`,
    email: `"email": { "subject", "preheader", "headline", "bodyHtml", "ctaText", "ctaUrl" }`
  };

  const requestedSchema = targetFormats.map(f => schemaHints[f]).filter(Boolean).join(', ');
  const userPrompt = [
    `Requested formats: ${targetFormats.join(', ')} | Aspect Ratio: ${aspectRatio}`,
    `Keywords: ${kwText}`,
    `Chat Instructions:\n${chatInstructions || 'Create modern, brand-aligned visuals and copy.'}`,
    `Return JSON with these exact root keys and bespoke layoutVnode trees: { ${requestedSchema} }`
  ].join('\n\n');

  const res = await callProviderJson({ ...creds, systemPrompt, userPrompt });
  if (formatOnly) {
    return {
      formatData: res.json[formatOnly] || res.json,
      usage: { provider: creds.provider, model: creds.model, inputTokens: res.inputTokens, outputTokens: res.outputTokens, costUsd: res.costUsd }
    };
  }
  return {
    outputs: res.json,
    aspectRatio,
    usage: { provider: creds.provider, model: creds.model, inputTokens: res.inputTokens, outputTokens: res.outputTokens, costUsd: res.costUsd }
  };
}

export async function refineCreationViaChat({
  creation,
  userMessage,
  selectedProducts = [],
  brandTruth,
  productsCatalog = [],
  mode = 'auto',
  llmModel = null,
  env = process.env
}) {
  const creds = getProviderCreds(env, mode, llmModel);
  if (creds.useOffline) {
    const updatedOutputs = structuredClone(creation.outputs || {});
    const firstKey = Object.keys(updatedOutputs)[0];
    if (firstKey === 'visual_post' && updatedOutputs.visual_post) {
      updatedOutputs.visual_post.headline = String(userMessage).slice(0, 60);
    } else if (firstKey === 'carousel' && updatedOutputs.carousel?.slides?.[0]) {
      updatedOutputs.carousel.slides[0].headline = String(userMessage).slice(0, 60);
    }
    return {
      reply: `Updated locally (${firstKey || 'output'}). Enable live AI mode in .env for conversational layout & copy edits.`,
      changedFormat: firstKey || null,
      updatedOutputs,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, provider: 'offline', model: 'chat-offline-v1' }
    };
  }

  const prods = resolveProducts(selectedProducts, productsCatalog);
  const systemPrompt = buildCreativeDirectorSystemPrompt(brandTruth, prods, productsCatalog, {
    aspectRatio: creation.aspectRatio || '4:5',
    stylePreset: creation.stylePreset || 'editorial_minimal'
  });
  const prompt = [
    `Refine the existing creation (copy and/or layoutVnode design) according to the new Chat Instruction.`,
    `Current state (JSON): ${JSON.stringify(creation.outputs)}`,
    `New Chat Instruction: "${userMessage}"`,
    `Respond as JSON: { "reply": "Short confirmation reply", "changedFormat": "format key or null", "updatedOutputs": { updated outputs object } }`
  ].join('\n');

  const res = await callProviderJson({ ...creds, systemPrompt, userPrompt: prompt });
  return {
    reply: res.json.reply || 'Updated!',
    changedFormat: res.json.changedFormat || null,
    updatedOutputs: res.json.updatedOutputs || creation.outputs,
    usage: { provider: creds.provider, model: creds.model, inputTokens: res.inputTokens, outputTokens: res.outputTokens, costUsd: res.costUsd }
  };
}
