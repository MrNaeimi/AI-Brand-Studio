import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Atomic-style JSON repository for creations, chat history, archive lifecycle, and exports.
 */
export class PackStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.packsFile = path.join(dataDir, 'packs.json');
    this.mediaRoot = path.join(dataDir, 'media');
    this.uploadsRoot = path.join(dataDir, 'uploads');
    this.exportsRoot = path.join(dataDir, 'exports');
  }

  async readAll() {
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.packsFile, 'utf8');
      const data = JSON.parse(raw);
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  async writeAll(items) {
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.writeFile(this.packsFile, JSON.stringify(items, null, 2), 'utf8');
  }

  async getById(id) {
    const items = await this.readAll();
    return items.find(p => p.id === id) || null;
  }

  async create(item) {
    const items = await this.readAll();
    items.unshift(item);
    await this.writeAll(items);
    return item;
  }

  async update(id, updaterFn) {
    const items = await this.readAll();
    const idx = items.findIndex(p => p.id === id);
    if (idx === -1) return null;
    items[idx] = await updaterFn(items[idx]);
    await this.writeAll(items);
    return items[idx];
  }

  async archiveUnapproved(reason = 'Unapproved draft archived') {
    const items = await this.readAll();
    const now = new Date().toISOString();
    let count = 0;
    const next = items.map(p => {
      if (p.status === 'needs_audit') {
        count += 1;
        return { ...p, status: 'archived', archivedAt: now, archiveReason: reason, updatedAt: now };
      }
      return p;
    });
    await this.writeAll(next);
    return count;
  }

  getPackMediaDir(id) {
    return path.join(this.mediaRoot, id);
  }

  getUploadsDir() {
    return this.uploadsRoot;
  }

  async exportApprovedPack(creation) {
    const outDir = path.join(this.exportsRoot, creation.id);
    await fs.mkdir(outDir, { recursive: true });

    const out = creation.outputs || {};
    if (out.visual_post) {
      await fs.writeFile(path.join(outDir, 'instagram-post-caption.txt'), out.visual_post.caption || '', 'utf8');
    }
    if (out.carousel) {
      await fs.writeFile(path.join(outDir, 'instagram-carousel-caption.txt'), out.carousel.caption || '', 'utf8');
    }
    if (out.reel) {
      await fs.writeFile(path.join(outDir, 'instagram-reel-caption.txt'), out.reel.caption || '', 'utf8');
    }
    if (out.blog_article) {
      const b = out.blog_article;
      await fs.writeFile(path.join(outDir, 'blog-content.html'), b.htmlBody || '', 'utf8');
      await fs.writeFile(
        path.join(outDir, 'blog-fields.txt'),
        [`Title: ${b.title || ''}`, `Handle: ${b.handle || ''}`, `SEO Title: ${b.seoTitle || ''}`, `Meta: ${b.metaDescription || ''}`, `Excerpt: ${b.excerpt || ''}`].join('\n'),
        'utf8'
      );
    }
    if (out.email) {
      const e = out.email;
      await fs.writeFile(
        path.join(outDir, 'email-campaign.html'),
        `<!-- Subject: ${e.subject || ''} -->\n<!-- Preheader: ${e.preheader || ''} -->\n<h1>${e.headline || ''}</h1>\n${e.bodyHtml || ''}\n<p><a href="${e.ctaUrl || ''}">${e.ctaText || ''}</a></p>`,
        'utf8'
      );
    }

    await fs.writeFile(path.join(outDir, 'creation-full.json'), JSON.stringify(creation, null, 2), 'utf8');

    const mediaDir = this.getPackMediaDir(creation.id);
    try {
      const files = await fs.readdir(mediaDir);
      for (const f of files) {
        if (f.endsWith('.png') || f.endsWith('.jpg') || f.endsWith('.mp4')) {
          await fs.copyFile(path.join(mediaDir, f), path.join(outDir, f));
        }
      }
    } catch {
      // ignore if media dir absent
    }
    return outDir;
  }
}
