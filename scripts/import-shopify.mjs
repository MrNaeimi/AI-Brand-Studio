/**
 * Generic Shopify /products.json importer for ai-brand-studio.
 * Usage: node scripts/import-shopify.mjs https://your-store.com
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRAND_DIR = path.resolve(__dirname, '..', 'brand');
const IMG_DIR = path.join(BRAND_DIR, 'assets', 'products');

const storeUrl = (process.argv[2] || '').replace(/\/+$/, '');
if (!storeUrl.startsWith('http')) {
  console.error('Usage: node scripts/import-shopify.mjs https://your-shopify-store.com');
  process.exit(1);
}

const res = await fetch(`${storeUrl}/products.json?limit=50`);
if (!res.ok) throw new Error(`Failed to fetch ${storeUrl}/products.json (HTTP ${res.status})`);
const data = await res.json();
const products = data.products || [];

await fs.mkdir(IMG_DIR, { recursive: true });
const catalog = [];

for (const p of products) {
  const handle = p.handle;
  const plainDesc = String(p.body_html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const variants = (p.variants || []).map(v => ({
    title: v.title,
    price: v.price,
    sku: v.sku || '',
    available: Boolean(v.available ?? true)
  }));
  const firstImg = p.images?.[0]?.src || null;
  let localFile = null;
  if (firstImg) {
    const sep = firstImg.includes('?') ? '&' : '?';
    const imgRes = await fetch(`${firstImg}${sep}width=900`);
    if (imgRes.ok) {
      const buf = Buffer.from(await imgRes.arrayBuffer());
      localFile = `products/${handle}.jpg`;
      await fs.writeFile(path.join(BRAND_DIR, 'assets', localFile), buf);
    }
  }
  catalog.push({
    id: p.id,
    handle,
    title: p.title,
    url: `${storeUrl}/products/${handle}`,
    price: variants[0]?.price || '0.00',
    currency: 'USD',
    isSet: false,
    audience: 'General',
    includedHandles: [],
    tags: p.tags || [],
    variants,
    descriptionText: plainDesc,
    primaryImage: localFile
  });
}

await fs.writeFile(path.join(BRAND_DIR, 'products-catalog.json'), JSON.stringify(catalog, null, 2), 'utf8');
console.log(`Imported ${catalog.length} products into brand/products-catalog.json`);
