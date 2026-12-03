import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

import { runComplianceLint } from '../src/compliance.js';
import { CostGuard, estimateLlmCostUsd } from '../src/cost-guard.js';
import { estimateGeminiImageCostUsd } from '../src/image-client.js';
import { buildOfflineCreation } from '../src/llm-client.js';
import { sanitizeSatoriVnode } from '../src/media-renderer.js';
import { createApp } from '../src/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const BRAND_PATH = path.join(PROJECT_ROOT, 'brand', 'brand-truth.json');
const CATALOG_PATH = path.join(PROJECT_ROOT, 'brand', 'products-catalog.json');

async function loadBrandAndCatalog() {
  const brandTruth = JSON.parse(await fs.readFile(BRAND_PATH, 'utf8'));
  const productsCatalog = JSON.parse(await fs.readFile(CATALOG_PATH, 'utf8'));
  return { brandTruth, productsCatalog };
}

test('Compliance lint blocks forbidden terms and checks enforced keywords', async () => {
  const { brandTruth, productsCatalog } = await loadBrandAndCatalog();
  const offline = buildOfflineCreation({
    chatInstructions: 'Minimal botanical ritual',
    keywords: ['fragrance-free'],
    formats: ['visual_post', 'blog_article'],
    aspectRatio: '4:5',
    stylePreset: 'editorial_minimal',
    selectedProducts: [productsCatalog[0]],
    brandTruth,
    productsCatalog
  });

  const cleanResult = runComplianceLint({ outputs: offline.outputs }, brandTruth);
  assert.equal(cleanResult.ok, true);

  const dirty = structuredClone(offline.outputs);
  dirty.visual_post.caption += ' This product cures eczema overnight.';
  const dirtyResult = runComplianceLint({ outputs: dirty }, brandTruth);
  assert.equal(dirtyResult.ok, false);
  assert.ok(dirtyResult.errors.some(e => e.code === 'COMPLIANCE_TERM_BLOCKED'));
});

test('CostGuard enforces MAX_MONTHLY_USD cap and Satori sanitizer handles node.children + fonts', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-cost-'));
  try {
    const imgEst = estimateGeminiImageCostUsd(2);
    assert.ok(imgEst > 0.035 && imgEst < 0.05);

    const guard = new CostGuard(tmpDir, 0.05);
    await guard.assertWithinBudget(0.03, '2026-12');
    await guard.recordCost({ action: 'test1', provider: 'gemini', model: 'gemini-3.5-flash-lite', costUsd: 0.03 }, '2026-12');

    await assert.rejects(
      () => guard.assertWithinBudget(0.03, '2026-12'),
      err => err.code === 'BUDGET_LIMIT_EXCEEDED' && err.statusCode === 402
    );

    assert.equal(estimateLlmCostUsd('offline', 'studio-offline-v1'), 0);

    const sanitized = sanitizeSatoriVnode(
      {
        type: 'div',
        props: { style: { display: 'grid', backgroundColor: '#0D1D3A' } },
        children: [
          { type: 'img', props: { src: '{{PRODUCT_IMAGE:calm-moisture-drops}}', style: { width: '300px', height: '300px' } } },
          { type: 'img', props: { src: 'https://external.example/pixel.png', style: { width: '10px', height: '10px' } } },
          { type: 'span', props: { style: { fontFamily: 'Instrument Serif' } }, children: ['everyday calm.'] }
        ]
      },
      {
        heroUri: 'data:image/png;base64,AAA',
        productUris: { 'calm-moisture-drops': 'data:image/png;base64,DROP' },
        width: 1080,
        height: 1350
      }
    );
    assert.equal(sanitized.props.style.display, 'flex');
    assert.equal(sanitized.props.children[0].props.src, 'data:image/png;base64,DROP');
    assert.equal(sanitized.props.children[1].props.src, 'data:image/png;base64,AAA');
    assert.equal(sanitized.props.children[2].props.style.fontFamily, 'Instrument Serif');
    assert.equal(sanitized.props.children[2].props.style.fontStyle, 'italic');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('E2E studio flow: brand API, format/size/style generation, download, archive & export', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-e2e-'));
  const { server } = await createApp({
    projectRoot: PROJECT_ROOT,
    dataDir: tmpDir,
    brandPath: BRAND_PATH,
    catalogPath: CATALOG_PATH,
    env: { LLM_PROVIDER: 'offline', MAX_MONTHLY_USD: '5' }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const stateData = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(stateData.products.length, 3);
    assert.equal(stateData.brandName, 'Lumen Botanicals');

    const brandData = await (await fetch(`${baseUrl}/api/brand`)).json();
    assert.equal(brandData.productsCatalog.filter(p => p.isSet).length, 1);

    const createRes = await fetch(`${baseUrl}/api/packs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatInstructions: 'Clean 1:1 product launch post',
        formats: ['visual_post'],
        aspectRatio: '1:1',
        stylePreset: 'editorial_minimal',
        selectedProductHandles: ['calm-moisture-drops'],
        mode: 'offline'
      })
    });
    assert.equal(createRes.status, 201);
    const pack = (await createRes.json()).pack;
    assert.equal(pack.media.imagesByFormat.visual_post[0].width, 1080);

    const imgFile = pack.media.imagesByFormat.visual_post[0].file;
    const dlRes = await fetch(`${baseUrl}/media/${pack.id}/${imgFile}?download=1`);
    assert.equal(dlRes.status, 200);
    const pngBytes = new Uint8Array(await dlRes.arrayBuffer());
    assert.deepEqual(Array.from(pngBytes.slice(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

    const uiHtml = await (await fetch(`${baseUrl}/`)).text();
    assert.ok(uiHtml.includes('Side-by-Side Packaging'));
    assert.ok(uiHtml.includes('getPackSourceAssets'));
    const assetRes = await fetch(`${baseUrl}/brand-assets/${stateData.products[0].primaryImage}`);
    assert.equal(assetRes.status, 200);

    await fetch(`${baseUrl}/api/packs/${pack.id}/archive`, { method: 'POST', body: '{}' });
    assert.equal((await (await fetch(`${baseUrl}/api/packs?status=archived`)).json()).packs.length, 1);

    await fetch(`${baseUrl}/api/packs/${pack.id}/restore`, { method: 'POST', body: '{}' });
    const appRes = await fetch(`${baseUrl}/api/packs/${pack.id}/approve`, { method: 'POST', body: '{}' });
    assert.equal(appRes.status, 200);
    const approved = (await appRes.json()).pack;
    assert.equal(approved.status, 'approved');
    const files = await fs.readdir(approved.exportDir);
    assert.ok(files.includes('instagram-post-caption.txt'));
    assert.ok(files.includes('post-1x1.png'));
  } finally {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Agent CLI skill runner executes info, generate, and bespoke render subcommands', async () => {
  const cliPath = path.join(PROJECT_ROOT, 'scripts', 'studio-cli.mjs');
  const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-brand-studio-cli-'));

  try {
    const infoRes = await execFileAsync('node', [cliPath, 'info']);
    const infoJson = JSON.parse(infoRes.stdout);
    assert.equal(infoJson.brandName, 'Lumen Botanicals');
    assert.equal(infoJson.products.length, 3);

    const genDir = path.join(tmpOut, 'gen-run');
    const genRes = await execFileAsync('node', [
      cliPath,
      'generate',
      '--prompt',
      'Gentle barrier care post',
      '--formats',
      'visual_post,carousel',
      '--slides',
      '3',
      '--aspect',
      '4:5',
      '--products',
      'calm-moisture-drops',
      '--out',
      genDir
    ]);
    const genJson = JSON.parse(genRes.stdout);
    assert.equal(genJson.ok, true);
    assert.equal(genJson.files.length, 4);
    const creationSaved = JSON.parse(await fs.readFile(path.join(genDir, 'creation.json'), 'utf8'));
    assert.equal(creationSaved.compliance.ok, true);

    const payloadPath = path.join(tmpOut, 'agent-payload.json');
    await fs.writeFile(
      payloadPath,
      JSON.stringify({
        aspectRatio: '1:1',
        outputs: {
          visual_post: {
            badge: 'AGENT TEST',
            headline: 'Bespoke agent layout',
            subline: 'Rendered locally at zero cost',
            caption: 'Fresh minimal routine'
          }
        }
      }),
      'utf8'
    );
    const renderDir = path.join(tmpOut, 'render-run');
    const renderRes = await execFileAsync('node', [
      cliPath,
      'render',
      '--input',
      payloadPath,
      '--products',
      'calm-moisture-drops',
      '--out',
      renderDir
    ]);
    const renderJson = JSON.parse(renderRes.stdout);
    assert.equal(renderJson.ok, true);
    assert.ok(renderJson.files.some(f => f.endsWith('post-1x1.png')));
  } finally {
    await fs.rm(tmpOut, { recursive: true, force: true });
  }
});
