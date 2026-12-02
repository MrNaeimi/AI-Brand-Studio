/**
 * Deterministic brand compliance, blog structure, and optional keyword linter ($0).
 */

function collectTextSegments(outputs) {
  const segments = [];
  if (!outputs || typeof outputs !== 'object') return segments;

  if (outputs.visual_post) {
    segments.push({ format: 'visual_post', field: 'headline', text: outputs.visual_post.headline || '' });
    segments.push({ format: 'visual_post', field: 'caption', text: outputs.visual_post.caption || '' });
  }
  if (outputs.visual_story) {
    (outputs.visual_story.frames || []).forEach((f, idx) => {
      segments.push({ format: 'visual_story', field: `frames[${idx}]`, text: `${f.headline || ''} ${f.body || ''}` });
    });
  }
  if (outputs.carousel) {
    segments.push({ format: 'carousel', field: 'caption', text: outputs.carousel.caption || '' });
    (outputs.carousel.slides || []).forEach((s, idx) => {
      segments.push({ format: 'carousel', field: `slides[${idx}]`, text: `${s.headline || ''} ${s.body || ''}` });
    });
  }
  if (outputs.reel) {
    segments.push({ format: 'reel', field: 'hook', text: outputs.reel.hook || '' });
    segments.push({ format: 'reel', field: 'caption', text: outputs.reel.caption || '' });
    (outputs.reel.scenes || []).forEach((sc, idx) => {
      segments.push({ format: 'reel', field: `scenes[${idx}]`, text: `${sc.onScreenText || ''} ${sc.voiceover || ''}` });
    });
  }
  if (outputs.blog_article) {
    const b = outputs.blog_article;
    segments.push({ format: 'blog_article', field: 'title', text: b.title || '' });
    segments.push({ format: 'blog_article', field: 'metaDescription', text: b.metaDescription || '' });
    segments.push({ format: 'blog_article', field: 'htmlBody', text: b.htmlBody || '' });
  }
  if (outputs.email) {
    const e = outputs.email;
    segments.push({ format: 'email', field: 'subject', text: e.subject || '' });
    segments.push({ format: 'email', field: 'bodyHtml', text: e.bodyHtml || '' });
  }
  return segments;
}

function stripHtml(input) {
  return String(input || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function runComplianceLint(creation, brandTruth) {
  const errors = [];
  const warnings = [];
  const outputs = creation?.outputs || {};
  const rules = brandTruth?.forbiddenComplianceTerms || [];

  const segments = collectTextSegments(outputs);
  const fullPlain = segments.map(s => stripHtml(s.text).toLowerCase()).join(' ');

  for (const seg of segments) {
    const plain = stripHtml(seg.text).toLowerCase();
    for (const rule of rules) {
      const term = String(rule.term || '').toLowerCase();
      if (!term) continue;
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
      if (regex.test(plain)) {
        errors.push({
          code: 'COMPLIANCE_TERM_BLOCKED',
          format: seg.format,
          field: seg.field,
          message: `Blocked term "${rule.term}" found (${rule.reason}). Suggested alternative: "${rule.alternative}"`
        });
      }
    }
  }

  if (outputs.blog_article) {
    const html = String(outputs.blog_article.htmlBody || '');
    if (!html) {
      errors.push({ code: 'BLOG_MISSING_BODY', format: 'blog_article', field: 'htmlBody', message: 'Blog HTML body cannot be empty.' });
    } else {
      if (/<h1[\s>]/i.test(html)) {
        warnings.push({ code: 'DUPLICATE_H1', format: 'blog_article', field: 'htmlBody', message: 'Avoid <h1> inside article HTML — the CMS theme renders the article title as <h1>.' });
      }
      if (!/<h2[^>]*>.*?(frequently asked|faq).*?<\/h2>/i.test(html) || !/<h3[^>]*>.*?<\/h3>/i.test(html)) {
        warnings.push({ code: 'FAQ_SCHEMA_INCOMPLETE', format: 'blog_article', field: 'htmlBody', message: 'Include <h2>Frequently Asked Questions</h2> and <h3>...</h3> items for FAQPage schema extraction.' });
      }
    }
  }

  if (creation?.enforceKeywords && Array.isArray(creation.keywords)) {
    for (const kw of creation.keywords) {
      const clean = String(kw || '').trim().toLowerCase();
      if (clean && !fullPlain.includes(clean)) {
        warnings.push({ code: 'KEYWORD_MISSING', format: Object.keys(outputs)[0] || 'all', field: 'keywords', message: `Requested keyword "${kw}" is missing from the generated copy.` });
      }
    }
  }

  return {
    ok: errors.length === 0,
    checkedAt: new Date().toISOString(),
    errors,
    warnings
  };
}
