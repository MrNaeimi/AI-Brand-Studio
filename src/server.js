import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runComplianceLint } from './compliance.js';
import { CostGuard } from './cost-guard.js';
import { ASPECT_DIMENSIONS, estimateGeminiImageCostUsd, generateOrSelectSceneVisual } from './image-client.js';
import { generateCreationContent, OUTPUT_FORMATS, refineCreationViaChat, VISUAL_STYLES } from './llm-client.js';
import { renderCreationMedia } from './media-renderer.js';
import { PackStore } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, '..');

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Payload too large (max 15 MB)');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4'
};

async function serveFileWithRange(req, res, filePath, forceDownload = false) {
  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_MAP[ext] || 'application/octet-stream';
    const extraHeaders = forceDownload
      ? { 'Content-Disposition': `attachment; filename="${path.basename(filePath)}"` }
      : {};

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
      if (!match) {
        res.writeHead(416, { 'Content-Range': `bytes */${data.length}` });
        res.end();
        return;
      }
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
      if (start >= data.length || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${data.length}` });
        res.end();
        return;
      }
      const chunk = data.subarray(start, end + 1);
      res.writeHead(206, {
        'Content-Type': mime,
        'Content-Length': chunk.length,
        'Content-Range': `bytes ${start}-${end}/${data.length}`,
        'Accept-Ranges': 'bytes',
        ...extraHeaders
      });
      res.end(chunk);
      return;
    }

    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': data.length,
      'Accept-Ranges': 'bytes',
      ...extraHeaders
    });
    res.end(data);
  } catch {
    sendJson(res, 404, { error: 'File not found' });
  }
}

export async function createApp({
  projectRoot = DEFAULT_ROOT,
  dataDir = process.env.DATA_DIR || path.join(DEFAULT_ROOT, 'data'),
  brandPath = path.join(DEFAULT_ROOT, 'brand', 'brand-truth.json'),
  catalogPath = path.join(DEFAULT_ROOT, 'brand', 'products-catalog.json'),
  env = process.env
} = {}) {
  const store = new PackStore(dataDir);
  const costGuard = new CostGuard(dataDir, env.MAX_MONTHLY_USD || 10);

  async function loadBrandData() {
    const brandTruth = JSON.parse(await fs.readFile(brandPath, 'utf8'));
    let productsCatalog = [];
    try {
      productsCatalog = JSON.parse(await fs.readFile(catalogPath, 'utf8'));
    } catch {
      productsCatalog = [];
    }
    return { brandTruth, productsCatalog };
  }

  function activeProviderInfo() {
    const p = (env.LLM_PROVIDER || '').toLowerCase();
    const hasLlmKey =
      (p === 'gemini' && Boolean(env.GEMINI_API_KEY)) ||
      (p === 'openai' && Boolean(env.OPENAI_API_KEY)) ||
      (p === 'anthropic' && Boolean(env.ANTHROPIC_API_KEY));
    const hasGeminiImage = Boolean(env.GEMINI_API_KEY);
    return {
      configuredProvider: hasLlmKey ? p : 'offline',
      model: hasLlmKey ? env.LLM_MODEL || 'gemini-3.5-flash-lite' : 'local-0usd',
      geminiImageEnabled: hasGeminiImage,
      geminiImageModel: hasGeminiImage ? env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image' : 'local-0usd',
      textModels: ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.8-flash', 'gemini-flash-lite-latest'],
      imageModels: ['gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image', 'gemini-nano-banana-2.1', 'gemini-3-pro-image']
    };
  }

  function resolveReferencePaths({ uploadedFiles, selectedProducts, useProductPhotos }) {
    const absPaths = [];
    for (const fname of uploadedFiles || []) {
      const safe = path.basename(String(fname || ''));
      if (safe) absPaths.push(path.join(store.getUploadsDir(), safe));
    }
    if (useProductPhotos) {
      for (const prod of selectedProducts || []) {
        if (prod.primaryImage) absPaths.push(path.join(projectRoot, 'brand', 'assets', prod.primaryImage));
      }
    }
    return absPaths;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = decodeURIComponent(url.pathname);
      const forceDl = url.searchParams.get('download') === '1';

      if (req.method === 'GET' && pathname === '/') {
        const html = await fs.readFile(path.join(projectRoot, 'public', 'index.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/brand-assets/')) {
        const rel = pathname.replace(/^\/brand-assets\//, '');
        const resolved = path.resolve(projectRoot, 'brand', 'assets', rel);
        const rootAllowed = path.resolve(projectRoot, 'brand', 'assets');
        if (!resolved.startsWith(rootAllowed + path.sep)) {
          sendJson(res, 403, { error: 'Forbidden' });
          return;
        }
        await serveFileWithRange(req, res, resolved, forceDl);
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
        const safeFile = path.basename(pathname.replace(/^\/uploads\//, ''));
        await serveFileWithRange(req, res, path.join(store.getUploadsDir(), safeFile), forceDl);
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/media/')) {
        const parts = pathname.replace(/^\/media\//, '').split('/');
        if (parts.length !== 2) {
          sendJson(res, 400, { error: 'Invalid media path' });
          return;
        }
        const filePath = path.join(store.getPackMediaDir(path.basename(parts[0])), path.basename(parts[1]));
        await serveFileWithRange(req, res, filePath, forceDl);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        const { brandTruth, productsCatalog } = await loadBrandData();
        const budget = await costGuard.getSummary();
        const packs = await store.readAll();
        const counts = {
          all: packs.length,
          needs_audit: packs.filter(p => p.status === 'needs_audit').length,
          approved: packs.filter(p => p.status === 'approved').length,
          archived: packs.filter(p => p.status === 'archived').length
        };
        sendJson(res, 200, {
          brandName: brandTruth.brandName,
          products: productsCatalog,
          formats: OUTPUT_FORMATS,
          aspectRatios: ASPECT_DIMENSIONS,
          styles: VISUAL_STYLES,
          provider: activeProviderInfo(),
          budget,
          counts
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/brand') {
        const { brandTruth, productsCatalog } = await loadBrandData();
        sendJson(res, 200, { brandTruth, productsCatalog });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/uploads') {
        const body = await readJsonBody(req);
        const cleanB64 = String(body.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
        if (!cleanB64) {
          sendJson(res, 400, { error: 'No image data provided.' });
          return;
        }
        let ext = path.extname(String(body.filename || 'ref.jpg').toLowerCase());
        if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) ext = '.jpg';
        const storedName = `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}${ext}`;
        await fs.mkdir(store.getUploadsDir(), { recursive: true });
        await fs.writeFile(path.join(store.getUploadsDir(), storedName), Buffer.from(cleanB64, 'base64'));
        sendJson(res, 201, { filename: storedName, url: `/uploads/${storedName}` });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/packs') {
        let packs = await store.readAll();
        const statusFilter = url.searchParams.get('status');
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        if (statusFilter && statusFilter !== 'all') packs = packs.filter(p => p.status === statusFilter);
        if (q) {
          packs = packs.filter(
            p =>
              String(p.title || '').toLowerCase().includes(q) ||
              String(p.chatInstructions || '').toLowerCase().includes(q) ||
              (p.keywords || []).some(k => String(k).toLowerCase().includes(q))
          );
        }
        sendJson(res, 200, { packs });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/packs') {
        const body = await readJsonBody(req);
        const chatInstructions = String(body.chatInstructions || '').trim();
        const formats = Array.isArray(body.formats) && body.formats.length > 0 ? body.formats : ['visual_post'];
        const aspectRatio = ASPECT_DIMENSIONS[body.aspectRatio] ? body.aspectRatio : (OUTPUT_FORMATS[formats[0]]?.defaultRatio || '4:5');
        const stylePreset = VISUAL_STYLES[body.stylePreset] ? body.stylePreset : 'editorial_minimal';
        const slideCount = Math.min(7, Math.max(3, Number(body.slideCount) || 4));
        const enforceKeywords = Boolean(body.enforceKeywords);
        const useProductPhotosAsRef = body.useProductPhotosAsRef !== false;

        const { brandTruth, productsCatalog } = await loadBrandData();
        const selectedHandles = Array.isArray(body.selectedProductHandles) ? body.selectedProductHandles : [];
        let selectedProducts = productsCatalog.filter(p => selectedHandles.includes(p.handle));
        if (selectedProducts.length === 0 && productsCatalog.length > 0) selectedProducts = [productsCatalog[0]];

        const keywords = Array.isArray(body.keywords) ? body.keywords.map(k => String(k).trim()).filter(Boolean) : [];
        const referenceFiles = Array.isArray(body.referenceFiles) ? body.referenceFiles : [];
        const mode = body.mode === 'offline' ? 'offline' : 'auto';
        const imageMode = body.imageMode === 'gemini_image' ? 'gemini_image' : 'product_only';
        const llmModel = body.llmModel ? String(body.llmModel) : null;
        const imageModel = body.imageModel ? String(body.imageModel) : null;

        const provInfo = activeProviderInfo();
        const llmEst = mode === 'offline' || provInfo.configuredProvider === 'offline' ? 0 : 0.015;
        const imgEst = imageMode === 'gemini_image' && provInfo.geminiImageEnabled
          ? estimateGeminiImageCostUsd(referenceFiles.length + selectedProducts.length)
          : 0;
        await costGuard.assertWithinBudget(llmEst + imgEst);

        const packId = `pack-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const mediaOutDir = store.getPackMediaDir(packId);

        const generated = await generateCreationContent({
          chatInstructions,
          keywords,
          formats,
          aspectRatio,
          stylePreset,
          slideCount,
          selectedProducts,
          brandTruth,
          productsCatalog,
          mode,
          llmModel,
          env
        });

        const refPaths = resolveReferencePaths({
          uploadedFiles: referenceFiles,
          selectedProducts,
          useProductPhotos: useProductPhotosAsRef
        });
        const visualRes = await generateOrSelectSceneVisual({
          imageMode,
          imageModel,
          aspectRatio,
          stylePreset,
          chatInstructions,
          selectedProducts,
          brandTruth,
          referenceImagePaths: refPaths,
          outDir: mediaOutDir,
          env
        });

        const totalCost = Number(((generated.usage.costUsd || 0) + (visualRes.costUsd || 0)).toFixed(5));
        const title = chatInstructions ? chatInstructions.slice(0, 56) : `${selectedProducts[0]?.title || brandTruth.brandName} · ${aspectRatio}`;

        const creation = {
          id: packId,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          title,
          chatInstructions,
          keywords,
          enforceKeywords,
          formats,
          aspectRatio,
          stylePreset,
          slideCount,
          selectedProductHandles: selectedProducts.map(p => p.handle),
          referenceFiles,
          useProductPhotosAsRef,
          imageMode,
          chatHistory: [
            {
              role: 'user',
              timestamp: new Date().toISOString(),
              text: chatInstructions || `${formats.join(', ')} (${aspectRatio}, ${VISUAL_STYLES[stylePreset]?.label})`,
              referenceUrls: referenceFiles.map(f => `/uploads/${path.basename(f)}`)
            },
            {
              role: 'assistant',
              timestamp: new Date().toISOString(),
              text: `Created: ${formats.map(f => OUTPUT_FORMATS[f]?.label || f).join(', ')} · ${aspectRatio} · ${VISUAL_STYLES[stylePreset]?.label} · Visual: ${visualRes.generatedByAi ? 'Gemini Image' : 'Local ($0)'}.`
            }
          ],
          status: 'needs_audit',
          approvedBy: null,
          approvedAt: null,
          archivedAt: null,
          archiveReason: null,
          exportDir: null,
          costUsd: totalCost,
          provider: generated.usage.provider,
          model: generated.usage.model,
          imageProvider: visualRes.provider,
          outputs: generated.outputs,
          lint: null,
          media: null
        };

        creation.lint = runComplianceLint(creation, brandTruth);
        creation.media = await renderCreationMedia({
          creation,
          brandTruth,
          projectRoot,
          mediaOutDir,
          visualResult: visualRes
        });

        await store.create(creation);

        let budget = await costGuard.recordCost({
          action: 'generate_creation',
          provider: generated.usage.provider,
          model: generated.usage.model,
          costUsd: generated.usage.costUsd,
          packId,
          tokens: { in: generated.usage.inputTokens, out: generated.usage.outputTokens }
        });
        if (visualRes.costUsd > 0) {
          budget = await costGuard.recordCost({
            action: 'gemini_image',
            provider: visualRes.provider,
            model: visualRes.model,
            costUsd: visualRes.costUsd,
            packId
          });
        }

        sendJson(res, 201, { pack: creation, budget });
        return;
      }

      const chatMatch = pathname.match(/^\/api\/packs\/([^/]+)\/chat$/);
      if (req.method === 'POST' && chatMatch) {
        const packId = chatMatch[1];
        const body = await readJsonBody(req);
        const message = String(body.message || '').trim();
        const newRefFiles = Array.isArray(body.referenceFiles) ? body.referenceFiles : [];
        const regenerateImage = Boolean(body.regenerateImage);
        if (!message && newRefFiles.length === 0 && !regenerateImage) {
          sendJson(res, 400, { error: 'Enter a chat instruction or attach a reference image.' });
          return;
        }

        const existing = await store.getById(packId);
        if (!existing) {
          sendJson(res, 404, { error: 'Item not found' });
          return;
        }

        const { brandTruth, productsCatalog } = await loadBrandData();
        const selectedProducts = productsCatalog.filter(p => (existing.selectedProductHandles || []).includes(p.handle));
        const mode = body.mode === 'offline' ? 'offline' : 'auto';
        const provInfo = activeProviderInfo();

        const llmEst = mode === 'offline' || provInfo.configuredProvider === 'offline' ? 0 : 0.01;
        const imgEst = regenerateImage && (body.imageMode || existing.imageMode) === 'gemini_image' && provInfo.geminiImageEnabled
          ? estimateGeminiImageCostUsd(newRefFiles.length + selectedProducts.length)
          : 0;
        await costGuard.assertWithinBudget(llmEst + imgEst);

        const refineRes = await refineCreationViaChat({
          creation: existing,
          userMessage: message || 'Update visual using the newly attached reference.',
          selectedProducts,
          brandTruth,
          productsCatalog,
          mode,
          llmModel: body.llmModel || null,
          env
        });

        let visualRes = null;
        const mergedRefs = [...newRefFiles, ...(existing.referenceFiles || [])];
        if (regenerateImage || newRefFiles.length > 0) {
          const refPaths = resolveReferencePaths({
            uploadedFiles: mergedRefs,
            selectedProducts,
            useProductPhotos: existing.useProductPhotosAsRef !== false
          });
          visualRes = await generateOrSelectSceneVisual({
            imageMode: regenerateImage ? (body.imageMode || existing.imageMode || 'product_only') : 'product_only',
            imageModel: body.imageModel || null,
            aspectRatio: existing.aspectRatio || '4:5',
            stylePreset: existing.stylePreset || 'editorial_minimal',
            chatInstructions: message || existing.chatInstructions,
            selectedProducts,
            brandTruth,
            referenceImagePaths: refPaths,
            outDir: store.getPackMediaDir(packId),
            env
          });
        }

        const addedCost = Number(((refineRes.usage.costUsd || 0) + (visualRes?.costUsd || 0)).toFixed(5));
        const updated = await store.update(packId, async prev => {
          const next = {
            ...prev,
            updatedAt: new Date().toISOString(),
            status: 'needs_audit',
            referenceFiles: mergedRefs,
            costUsd: Number(((prev.costUsd || 0) + addedCost).toFixed(5)),
            outputs: refineRes.updatedOutputs,
            chatHistory: [
              ...(prev.chatHistory || []),
              {
                role: 'user',
                timestamp: new Date().toISOString(),
                text: message || 'Uploaded new reference image',
                referenceUrls: newRefFiles.map(f => `/uploads/${path.basename(f)}`)
              },
              {
                role: 'assistant',
                timestamp: new Date().toISOString(),
                text: refineRes.reply
              }
            ]
          };
          next.lint = runComplianceLint(next, brandTruth);
          next.media = await renderCreationMedia({
            creation: next,
            brandTruth,
            projectRoot,
            mediaOutDir: store.getPackMediaDir(packId),
            visualResult: visualRes,
            targetFormat: visualRes ? null : refineRes.changedFormat,
            existingMedia: prev.media
          });
          return next;
        });

        const budget = await costGuard.recordCost({
          action: 'chat_refine',
          provider: refineRes.usage.provider,
          model: refineRes.usage.model,
          costUsd: addedCost,
          packId,
          tokens: { in: refineRes.usage.inputTokens, out: refineRes.usage.outputTokens }
        });

        sendJson(res, 200, { pack: updated, budget, reply: refineRes.reply });
        return;
      }

      const chMatch = pathname.match(/^\/api\/packs\/([^/]+)\/channel$/);
      if (req.method === 'PATCH' && chMatch) {
        const packId = chMatch[1];
        const body = await readJsonBody(req);
        const fmt = body.format || body.channel;
        if (!OUTPUT_FORMATS[fmt]) {
          sendJson(res, 400, { error: 'Invalid format' });
          return;
        }
        const { brandTruth } = await loadBrandData();
        const updated = await store.update(packId, async prev => {
          const next = {
            ...prev,
            updatedAt: new Date().toISOString(),
            status: 'needs_audit',
            outputs: { ...prev.outputs, [fmt]: { ...prev.outputs[fmt], ...body.data } }
          };
          next.lint = runComplianceLint(next, brandTruth);
          next.media = await renderCreationMedia({
            creation: next,
            brandTruth,
            projectRoot,
            mediaOutDir: store.getPackMediaDir(packId),
            targetFormat: fmt,
            existingMedia: prev.media
          });
          return next;
        });
        if (!updated) {
          sendJson(res, 404, { error: 'Item not found' });
          return;
        }
        sendJson(res, 200, { pack: updated });
        return;
      }

      const regenMatch = pathname.match(/^\/api\/packs\/([^/]+)\/regenerate$/);
      if (req.method === 'POST' && regenMatch) {
        const packId = regenMatch[1];
        const body = await readJsonBody(req);
        const fmt = body.format || body.channel;
        if (!OUTPUT_FORMATS[fmt]) {
          sendJson(res, 400, { error: 'Invalid format' });
          return;
        }
        const existing = await store.getById(packId);
        if (!existing) {
          sendJson(res, 404, { error: 'Item not found' });
          return;
        }

        const { brandTruth, productsCatalog } = await loadBrandData();
        const selectedProducts = productsCatalog.filter(p => (existing.selectedProductHandles || []).includes(p.handle));
        const mode = body.mode === 'offline' ? 'offline' : 'auto';
        const preflight = mode === 'offline' || activeProviderInfo().configuredProvider === 'offline' ? 0 : 0.005;
        await costGuard.assertWithinBudget(preflight);

        const regen = await generateCreationContent({
          chatInstructions: existing.chatInstructions,
          keywords: existing.keywords,
          formats: existing.formats,
          aspectRatio: existing.aspectRatio,
          stylePreset: existing.stylePreset,
          slideCount: existing.slideCount,
          selectedProducts,
          brandTruth,
          productsCatalog,
          mode,
          llmModel: body.llmModel || null,
          formatOnly: fmt,
          env
        });

        const updated = await store.update(packId, async prev => {
          const next = {
            ...prev,
            updatedAt: new Date().toISOString(),
            status: 'needs_audit',
            costUsd: Number(((prev.costUsd || 0) + regen.usage.costUsd).toFixed(5)),
            outputs: { ...prev.outputs, [fmt]: regen.formatData }
          };
          next.lint = runComplianceLint(next, brandTruth);
          next.media = await renderCreationMedia({
            creation: next,
            brandTruth,
            projectRoot,
            mediaOutDir: store.getPackMediaDir(packId),
            targetFormat: fmt,
            existingMedia: prev.media
          });
          return next;
        });

        const budget = await costGuard.recordCost({
          action: `regenerate_${fmt}`,
          provider: regen.usage.provider,
          model: regen.usage.model,
          costUsd: regen.usage.costUsd,
          packId,
          tokens: { in: regen.usage.inputTokens, out: regen.usage.outputTokens }
        });

        sendJson(res, 200, { pack: updated, budget });
        return;
      }

      const approveMatch = pathname.match(/^\/api\/packs\/([^/]+)\/approve$/);
      if (req.method === 'POST' && approveMatch) {
        const packId = approveMatch[1];
        const body = await readJsonBody(req);
        const existing = await store.getById(packId);
        if (!existing) {
          sendJson(res, 404, { error: 'Item not found' });
          return;
        }
        const { brandTruth } = await loadBrandData();
        const lint = runComplianceLint(existing, brandTruth);
        if (!lint.ok) {
          sendJson(res, 422, { error: 'Approval blocked: resolve compliance errors first.', lint });
          return;
        }
        const updated = await store.update(packId, async prev => {
          const approvedPack = {
            ...prev,
            status: 'approved',
            approvedBy: String(body.operatorName || 'Operator').trim() || 'Operator',
            approvedAt: new Date().toISOString(),
            archivedAt: null,
            archiveReason: null,
            updatedAt: new Date().toISOString(),
            lint
          };
          approvedPack.exportDir = await store.exportApprovedPack(approvedPack);
          return approvedPack;
        });
        sendJson(res, 200, { pack: updated });
        return;
      }

      const archiveMatch = pathname.match(/^\/api\/packs\/([^/]+)\/archive$/);
      if (req.method === 'POST' && archiveMatch) {
        const packId = archiveMatch[1];
        const body = await readJsonBody(req);
        const updated = await store.update(packId, async prev => ({
          ...prev,
          status: 'archived',
          archivedAt: new Date().toISOString(),
          archiveReason: String(body.reason || 'Unapproved — archived by operator').trim(),
          updatedAt: new Date().toISOString()
        }));
        if (!updated) {
          sendJson(res, 404, { error: 'Item not found' });
          return;
        }
        sendJson(res, 200, { pack: updated });
        return;
      }

      const restoreMatch = pathname.match(/^\/api\/packs\/([^/]+)\/restore$/);
      if (req.method === 'POST' && restoreMatch) {
        const packId = restoreMatch[1];
        const updated = await store.update(packId, async prev => ({
          ...prev,
          status: 'needs_audit',
          archivedAt: null,
          archiveReason: null,
          updatedAt: new Date().toISOString()
        }));
        if (!updated) {
          sendJson(res, 404, { error: 'Item not found' });
          return;
        }
        sendJson(res, 200, { pack: updated });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/packs/archive-unapproved') {
        const body = await readJsonBody(req);
        const archivedCount = await store.archiveUnapproved(
          String(body.reason || 'Batch archived unapproved drafts')
        );
        sendJson(res, 200, { archivedCount });
        return;
      }

      sendJson(res, 404, { error: 'Route not found' });
    } catch (err) {
      const status = err.statusCode || 500;
      sendJson(res, status, { error: err.message || 'Server error', code: err.code || 'INTERNAL_ERROR' });
    }
  });

  return { server, store, costGuard };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3100);
  const host = process.env.HOST || '0.0.0.0';
  const { server } = await createApp();
  server.listen(port, host, () => {
    console.log(`AI Brand Studio running at http://localhost:${port}`);
  });
}
