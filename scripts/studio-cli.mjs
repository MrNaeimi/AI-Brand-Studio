#!/usr/bin/env node
/**
 * CLI runner for AI Brand Studio — lets AI agents (Claude Code, Cursor, Codex)
 * inspect brand rules, generate copy/visuals, lint compliance, and render PNGs + MP4 reels.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runComplianceLint } from '../src/compliance.js';
import { generateOrSelectSceneVisual } from '../src/image-client.js';
import { generateCreationContent } from '../src/llm-client.js';
import { renderCreationMedia } from '../src/media-renderer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

async function loadBrandContext(brandDir) {
  const truthPath = path.join(brandDir, 'brand-truth.json');
  const catalogPath = path.join(brandDir, 'products-catalog.json');
  const [truthRaw, catalogRaw] = await Promise.all([
    fs.readFile(truthPath, 'utf8'),
    fs.readFile(catalogPath, 'utf8').catch(() => '[]')
  ]);
  return {
    brandTruth: JSON.parse(truthRaw),
    productsCatalog: JSON.parse(catalogRaw)
  };
}

function selectProducts(productsCatalog, handlesCsv) {
  if (!handlesCsv) return productsCatalog.slice(0, 1);
  const tokens = handlesCsv.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!tokens.length) return productsCatalog.slice(0, 1);
  return productsCatalog.filter(
    p => tokens.includes(String(p.handle || '').toLowerCase()) || tokens.includes(String(p.id || '').toLowerCase())
  );
}

function collectReferencePaths(brandDir, selectedProducts, extraRefs = []) {
  const paths = [];
  for (const ref of extraRefs) {
    if (ref) paths.push(path.resolve(ref));
  }
  for (const prod of selectedProducts) {
    if (prod.primaryImage) {
      paths.push(path.join(brandDir, 'assets', prod.primaryImage));
    }
  }
  return paths;
}

function printUsage() {
  console.log(`AI Brand Studio CLI

Usage:
  node scripts/studio-cli.mjs info [--brand-dir ./brand]
  node scripts/studio-cli.mjs generate --prompt "..." [options]
  node scripts/studio-cli.mjs render --input payload.json [options]

Options (generate / render):
  --brand-dir <dir>       Path to brand directory (default: ./brand)
  --out <dir>             Output directory (default: ./output/studio-run)
  --formats <csv>         visual_post,visual_story,carousel,reel,blog_article,email
  --aspect <ratio>        1:1 | 4:5 | 9:16 | 16:9 (default: 4:5)
  --style <preset>        editorial_minimal | warm_organic | studio_clean | bold_contrast | custom_chat
  --slides <n>            Carousel slide count (default: 4)
  --products <csv>        Product handles or IDs from brand/products-catalog.json
  --keywords <csv>        Optional target keywords
  --enforce-keywords      Flag missing keywords in compliance output
  --mode <mode>           offline | auto (default: offline unless LLM API key & --mode auto)
  --image-mode <mode>     product_only | gemini_image (default: product_only)
  --ref <path>            Additional moodboard or product reference image path
`);
}

async function runInfo(values) {
  const brandDir = path.resolve(values['brand-dir'] || path.join(PROJECT_ROOT, 'brand'));
  const { brandTruth, productsCatalog } = await loadBrandContext(brandDir);
  console.log(
    JSON.stringify(
      {
        brandName: brandTruth.brandName,
        origin: brandTruth.origin,
        website: brandTruth.website,
        language: brandTruth.language,
        visualTokens: brandTruth.visualTokens,
        forbiddenComplianceTerms: brandTruth.forbiddenComplianceTerms || [],
        products: productsCatalog.map(p => ({
          id: p.id,
          handle: p.handle,
          title: p.title,
          price: p.price,
          currency: p.currency,
          isSet: Boolean(p.isSet),
          primaryImage: p.primaryImage
        }))
      },
      null,
      2
    )
  );
}

async function finalizeAndRender({
  creation,
  brandDir,
  brandTruth,
  selectedProducts,
  outDir,
  imageMode,
  extraRefs
}) {
  await fs.mkdir(outDir, { recursive: true });
  const refPaths = collectReferencePaths(brandDir, selectedProducts, extraRefs);

  const visualResult = await generateOrSelectSceneVisual({
    imageMode,
    aspectRatio: creation.aspectRatio,
    stylePreset: creation.stylePreset,
    chatInstructions: creation.chatInstructions,
    selectedProducts,
    brandTruth,
    referenceImagePaths: refPaths,
    outDir
  });

  const media = await renderCreationMedia({
    creation,
    brandTruth,
    projectRoot: PROJECT_ROOT,
    mediaOutDir: outDir,
    visualResult
  });

  const compliance = runComplianceLint(creation, brandTruth);
  await fs.writeFile(path.join(outDir, 'creation.json'), JSON.stringify({ ...creation, compliance, media }, null, 2), 'utf8');

  const generatedFiles = [];
  for (const list of Object.values(media.imagesByFormat || {})) {
    for (const item of list || []) {
      generatedFiles.push(path.join(outDir, item.file));
    }
  }
  if (media.reelVideo) {
    generatedFiles.push(path.join(outDir, media.reelVideo));
  }

  console.log(
    JSON.stringify(
      {
        ok: compliance.ok,
        brandName: brandTruth.brandName,
        aspectRatio: creation.aspectRatio,
        stylePreset: creation.stylePreset,
        outputDir: outDir,
        files: generatedFiles,
        ffmpegNote: media.ffmpegNote || null,
        compliance,
        usage: creation.usage || { provider: 'agent-supplied', costUsd: 0 }
      },
      null,
      2
    )
  );
}

async function runGenerate(values) {
  const brandDir = path.resolve(values['brand-dir'] || path.join(PROJECT_ROOT, 'brand'));
  const outDir = path.resolve(values.out || path.join(PROJECT_ROOT, 'output', `run-${Date.now()}`));
  const { brandTruth, productsCatalog } = await loadBrandContext(brandDir);
  const selectedProducts = selectProducts(productsCatalog, values.products);

  const formats = String(values.formats || 'visual_post')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const keywords = String(values.keywords || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const aspectRatio = values.aspect || '4:5';
  const stylePreset = values.style || 'editorial_minimal';
  const slideCount = Number(values.slides) || 4;
  const mode = values.mode || 'offline';
  const imageMode = values['image-mode'] || 'product_only';
  const chatInstructions = values.prompt || `Create an on-brand ${formats.join(', ')} asset.`;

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
    mode
  });

  const creation = {
    id: `cli-${Date.now()}`,
    chatInstructions,
    keywords,
    enforceKeywords: Boolean(values['enforce-keywords']),
    aspectRatio: generated.aspectRatio || aspectRatio,
    stylePreset,
    outputs: generated.outputs,
    usage: generated.usage
  };

  await finalizeAndRender({
    creation,
    brandDir,
    brandTruth,
    selectedProducts,
    outDir,
    imageMode,
    extraRefs: values.ref ? [values.ref] : []
  });
}

async function runRender(values) {
  if (!values.input) {
    throw new Error('Missing --input <payload.json> for render command.');
  }
  const brandDir = path.resolve(values['brand-dir'] || path.join(PROJECT_ROOT, 'brand'));
  const outDir = path.resolve(values.out || path.join(PROJECT_ROOT, 'output', `render-${Date.now()}`));
  const { brandTruth, productsCatalog } = await loadBrandContext(brandDir);

  const rawPayload = JSON.parse(await fs.readFile(path.resolve(values.input), 'utf8'));
  const outputs = rawPayload.outputs || rawPayload;
  const selectedProducts = selectProducts(
    productsCatalog,
    values.products || (rawPayload.selectedProductHandles || []).join(',')
  );

  const creation = {
    id: `cli-render-${Date.now()}`,
    chatInstructions: rawPayload.chatInstructions || '',
    keywords: rawPayload.keywords || [],
    enforceKeywords: Boolean(values['enforce-keywords'] ?? rawPayload.enforceKeywords),
    aspectRatio: values.aspect || rawPayload.aspectRatio || '4:5',
    stylePreset: values.style || rawPayload.stylePreset || 'editorial_minimal',
    outputs,
    usage: { provider: 'agent-authored', costUsd: 0 }
  };

  await finalizeAndRender({
    creation,
    brandDir,
    brandTruth,
    selectedProducts,
    outDir,
    imageMode: values['image-mode'] || 'product_only',
    extraRefs: values.ref ? [values.ref] : []
  });
}

async function main() {
  const subcommand = process.argv[2];
  if (!subcommand || subcommand === '--help' || subcommand === '-h') {
    printUsage();
    return;
  }

  const { values } = parseArgs({
    args: process.argv.slice(3),
    options: {
      'brand-dir': { type: 'string' },
      out: { type: 'string' },
      prompt: { type: 'string' },
      formats: { type: 'string' },
      aspect: { type: 'string' },
      style: { type: 'string' },
      slides: { type: 'string' },
      products: { type: 'string' },
      keywords: { type: 'string' },
      'enforce-keywords': { type: 'boolean', default: false },
      mode: { type: 'string' },
      'image-mode': { type: 'string' },
      ref: { type: 'string' },
      input: { type: 'string' }
    },
    allowPositionals: true
  });

  if (subcommand === 'info') {
    await runInfo(values);
  } else if (subcommand === 'generate') {
    await runGenerate(values);
  } else if (subcommand === 'render') {
    await runRender(values);
  } else {
    throw new Error(`Unknown subcommand "${subcommand}". Run with --help for usage.`);
  }
}

main().catch(err => {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
});
