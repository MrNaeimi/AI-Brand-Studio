import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { ASPECT_DIMENSIONS } from './image-client.js';

const execFileAsync = promisify(execFile);

let cachedFonts = null;
let cachedBrandAssets = null;

async function loadFonts(projectRoot) {
  if (cachedFonts) return cachedFonts;
  const popDir = path.join(projectRoot, 'node_modules', '@fontsource', 'poppins', 'files');
  const epiDir = path.join(projectRoot, 'node_modules', '@fontsource', 'epilogue', 'files');
  const serDir = path.join(projectRoot, 'node_modules', '@fontsource', 'instrument-serif', 'files');

  const [p400, p600, p700, e400, e600, e700, s400i] = await Promise.all([
    fs.readFile(path.join(popDir, 'poppins-latin-400-normal.woff')),
    fs.readFile(path.join(popDir, 'poppins-latin-600-normal.woff')),
    fs.readFile(path.join(popDir, 'poppins-latin-700-normal.woff')),
    fs.readFile(path.join(epiDir, 'epilogue-latin-400-normal.woff')),
    fs.readFile(path.join(epiDir, 'epilogue-latin-600-normal.woff')),
    fs.readFile(path.join(epiDir, 'epilogue-latin-700-normal.woff')),
    fs.readFile(path.join(serDir, 'instrument-serif-latin-400-italic.woff'))
  ]);

  cachedFonts = [
    { name: 'Epilogue', data: e400, weight: 400, style: 'normal' },
    { name: 'Epilogue', data: e600, weight: 600, style: 'normal' },
    { name: 'Epilogue', data: e700, weight: 700, style: 'normal' },
    { name: 'Instrument Serif', data: s400i, weight: 400, style: 'italic' },
    { name: 'Poppins', data: p400, weight: 400, style: 'normal' },
    { name: 'Poppins', data: p600, weight: 600, style: 'normal' },
    { name: 'Poppins', data: p700, weight: 700, style: 'normal' }
  ];
  return cachedFonts;
}

function detectImageMime(buf) {
  if (!buf || buf.length < 12) return 'application/octet-stream';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return 'application/octet-stream';
}

async function hasFfmpeg() {
  try {
    await execFileAsync('ffmpeg', ['-version']);
    return true;
  } catch {
    return false;
  }
}

async function fileToDataUri(filePath) {
  if (!filePath) return '';
  try {
    let buf = await fs.readFile(filePath);
    let mime = detectImageMime(buf);
    if (mime === 'image/webp' && (await hasFfmpeg())) {
      const tmpPng = `${filePath}.satori.png`;
      await execFileAsync('ffmpeg', ['-y', '-i', filePath, '-frames:v', '1', tmpPng]);
      buf = await fs.readFile(tmpPng);
      mime = 'image/png';
      await fs.unlink(tmpPng).catch(() => {});
    }
    if (mime !== 'image/png' && mime !== 'image/jpeg') return '';
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

async function loadBrandAssets(projectRoot) {
  if (cachedBrandAssets) return cachedBrandAssets;
  const logoUri = await fileToDataUri(path.join(projectRoot, 'brand', 'assets', 'brand-wordmark.png'));
  const productUris = {};
  try {
    const prodDir = path.join(projectRoot, 'brand', 'assets', 'products');
    const files = await fs.readdir(prodDir);
    for (const f of files) {
      const handle = path.basename(f, path.extname(f));
      productUris[handle] = await fileToDataUri(path.join(prodDir, f));
    }
  } catch {
    // ignore if absent
  }
  cachedBrandAssets = { logoUri, productUris };
  return cachedBrandAssets;
}

function h(type, style, ...children) {
  const flatChildren = children.flat().filter(c => c !== null && c !== undefined && c !== false);
  const props = { style };
  if (flatChildren.length === 1) props.children = flatChildren[0];
  else if (flatChildren.length > 1) props.children = flatChildren;
  return { type, props };
}

function imgNode(src, style) {
  return { type: 'img', props: { src, style } };
}

/**
 * Sanitizes an AI-authored Satori flexbox node tree and substitutes safe local asset URIs.
 */
export function sanitizeSatoriVnode(node, { heroUri = '', logoUri = '', productUris = {}, width = 1080, height = 1350 } = {}, isRoot = true) {
  if (node === null || node === undefined || typeof node === 'boolean') return null;
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (typeof node !== 'object') return null;

  const allowedTypes = new Set(['div', 'span', 'p', 'h1', 'h2', 'h3', 'img']);
  const type = allowedTypes.has(node.type) ? node.type : 'div';
  const rawProps = node.props && typeof node.props === 'object' ? node.props : {};
  const styleSource = rawProps.style || node.style;
  const rawStyle = styleSource && typeof styleSource === 'object' ? { ...styleSource } : {};

  delete rawStyle.gridTemplateColumns;
  delete rawStyle.gridTemplateRows;
  delete rawStyle.animation;
  delete rawStyle.transition;
  if (rawStyle.display === 'grid' || rawStyle.display === 'inline-grid') rawStyle.display = 'flex';
  if (rawStyle.fontFamily) {
    const ff = String(rawStyle.fontFamily).toLowerCase();
    if (ff.includes('instrument')) {
      rawStyle.fontFamily = 'Instrument Serif';
      rawStyle.fontStyle = 'italic';
      rawStyle.fontWeight = 400;
    } else if (ff.includes('epilogue')) {
      rawStyle.fontFamily = 'Epilogue';
    } else {
      rawStyle.fontFamily = 'Poppins';
    }
  }

  if (type === 'img') {
    let src = String(rawProps.src || node.src || '');
    const prodMatch = src.match(/\{\{PRODUCT_IMAGE:([^}]+)\}\}/);
    if (prodMatch) src = productUris[prodMatch[1].trim()] || heroUri;
    else if (src.includes('{{LOGO}}')) src = logoUri;
    else if (src.includes('{{HERO_IMAGE}}') || src.includes('{{PRODUCT_IMAGE}}')) src = heroUri;
    else if (!src.startsWith('data:image/')) src = heroUri;
    if (!src) return null;

    if (!rawStyle.objectFit) rawStyle.objectFit = 'contain';
    return { type: 'img', props: { src, style: rawStyle } };
  }

  let children = rawProps.children !== undefined ? rawProps.children : node.children;
  if (Array.isArray(children)) {
    children = children
      .map(c => sanitizeSatoriVnode(c, { heroUri, logoUri, productUris, width, height }, false))
      .filter(c => c !== null && c !== '');
  } else if (children !== undefined && children !== null) {
    const single = sanitizeSatoriVnode(children, { heroUri, logoUri, productUris, width, height }, false);
    children = single !== null ? single : undefined;
  }

  const hasElementChild = Array.isArray(children)
    ? children.some(c => typeof c === 'object')
    : (typeof children === 'object' && children !== null);
  if (hasElementChild && rawStyle.display !== 'flex') {
    rawStyle.display = 'flex';
    if (!rawStyle.flexDirection) rawStyle.flexDirection = 'column';
  }
  if (isRoot) {
    rawStyle.display = 'flex';
    if (!rawStyle.flexDirection) rawStyle.flexDirection = 'column';
    rawStyle.width = `${width}px`;
    rawStyle.height = `${height}px`;
    if (!rawStyle.fontFamily) rawStyle.fontFamily = 'Epilogue';
    if (!rawStyle.backgroundColor) rawStyle.backgroundColor = '#FAFAFA';
  }

  const nextProps = { style: rawStyle };
  if (Array.isArray(children)) {
    if (children.length === 1) nextProps.children = children[0];
    else if (children.length > 1) nextProps.children = children;
  } else if (children !== undefined) {
    nextProps.children = children;
  }
  return { type, props: nextProps };
}

export async function renderNodeToPng(vnode, width, height, projectRoot, outPath) {
  const fonts = await loadFonts(projectRoot);
  const svg = await satori(vnode, { width, height, fonts });
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: width } });
  const pngBuffer = resvg.render().asPng();
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, pngBuffer);
  return { path: outPath, bytes: pngBuffer.length, width, height };
}

function buildFallbackVnode({ width, height, tag, headline, body, stylePreset, heroUri, logoUri, tokens, brandName, websiteLabel }) {
  const dark = stylePreset === 'bold_contrast';
  const bg = dark ? (tokens.navy || '#0D1D3A') : stylePreset === 'warm_organic' ? (tokens.cream || '#FCFAE9') : '#FAFAFA';
  const fg = dark ? (tokens.cream || '#FCFAE9') : (tokens.navy || '#0D1D3A');
  const muted = dark ? '#CBD5E1' : (tokens.muted || '#52525B');
  const isWide = width > height;
  const pad = Math.round(Math.min(width, height) * 0.065);

  return h(
    'div',
    {
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      width: '100%',
      height: '100%',
      backgroundColor: bg,
      padding: `${pad}px`,
      fontFamily: 'Epilogue',
      color: fg
    },
    h(
      'div',
      { display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' },
      !dark && logoUri
        ? imgNode(logoUri, { height: '24px', objectFit: 'contain' })
        : h('div', { fontSize: '20px', fontWeight: 700, letterSpacing: '0.12em', color: fg }, String(brandName || 'STUDIO').toUpperCase()),
      tag ? h('div', { fontSize: '15px', fontWeight: 600, color: muted }, String(tag).slice(0, 32)) : null
    ),
    h(
      'div',
      {
        display: 'flex',
        flexDirection: isWide ? 'row' : 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '28px',
        flexGrow: 1
      },
      heroUri
        ? h(
            'div',
            {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: isWide ? '46%' : '100%',
              height: isWide ? '100%' : `${Math.round(height * 0.48)}px`,
              backgroundColor: '#FFFFFF',
              padding: '16px'
            },
            imgNode(heroUri, { width: '100%', height: '100%', objectFit: 'contain' })
          )
        : null,
      h(
        'div',
        { display: 'flex', flexDirection: 'column', gap: '14px', width: isWide && heroUri ? '50%' : '100%' },
        h('div', { fontSize: isWide ? '40px' : '46px', fontWeight: 700, lineHeight: 1.15, color: fg }, String(headline || '').slice(0, 88)),
        body ? h('div', { fontSize: '23px', fontWeight: 400, lineHeight: 1.45, color: muted }, String(body).slice(0, 180)) : null
      )
    ),
    h('div', { display: 'flex', justifyContent: 'flex-end', fontSize: '15px', color: muted }, websiteLabel || '')
  );
}

async function renderWithCustomLayout({ customVnode, fallbackArgs, width, height, projectRoot, outPath, heroUri, brandAssets }) {
  const { logoUri, productUris } = brandAssets;
  if (customVnode && typeof customVnode === 'object') {
    try {
      const sanitized = sanitizeSatoriVnode(customVnode, { heroUri, logoUri, productUris, width, height }, true);
      if (sanitized) return await renderNodeToPng(sanitized, width, height, projectRoot, outPath);
    } catch (err) {
      console.warn(`Custom layout fallback (${path.basename(outPath)}):`, err.message);
    }
  }
  const fb = buildFallbackVnode({ ...fallbackArgs, width, height, heroUri, logoUri });
  return renderNodeToPng(fb, width, height, projectRoot, outPath);
}

async function buildMotionMp4FromScenes(sceneFiles, durationsSec, outMp4Path) {
  if (!(await hasFfmpeg()) || sceneFiles.length === 0) {
    return { generated: false, reason: 'ffmpeg not installed on host (enabled automatically inside Docker)' };
  }
  const concatFile = outMp4Path.replace(/\.mp4$/, '.concat.txt');
  const lines = [];
  for (let i = 0; i < sceneFiles.length; i++) {
    const dur = Math.max(2, Number(durationsSec[i]) || 3.5);
    lines.push(`file '${sceneFiles[i].replace(/'/g, "'\\''")}'`);
    lines.push(`duration ${dur}`);
  }
  lines.push(`file '${sceneFiles[sceneFiles.length - 1].replace(/'/g, "'\\''")}'`);
  await fs.writeFile(concatFile, lines.join('\n'), 'utf8');

  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', concatFile,
    '-vf', 'fps=30,scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
    '-c:v', 'libx264',
    '-movflags', '+faststart',
    outMp4Path
  ]);
  const stat = await fs.stat(outMp4Path);
  return { generated: true, path: outMp4Path, bytes: stat.size };
}

export async function renderCreationMedia({
  creation,
  brandTruth,
  projectRoot,
  mediaOutDir,
  visualResult = null,
  targetFormat = null,
  existingMedia = null
}) {
  const tokens = brandTruth.visualTokens || {};
  const brandName = brandTruth.brandName || 'Brand';
  const websiteLabel = String(brandTruth.website || '').replace(/^https?:\/\//, '');
  const brandAssets = await loadBrandAssets(projectRoot);
  const ratioKey = ASPECT_DIMENSIONS[creation.aspectRatio] ? creation.aspectRatio : '4:5';
  const dim = ASPECT_DIMENSIONS[ratioKey];
  const stylePreset = creation.stylePreset || 'editorial_minimal';

  const heroAbs = visualResult?.sceneImagePath || existingMedia?.heroVisualAbsPath || null;
  const heroUri = await fileToDataUri(heroAbs);
  await fs.mkdir(mediaOutDir, { recursive: true });

  const media = existingMedia
    ? { ...existingMedia }
    : { heroVisualAbsPath: heroAbs, pureAiImage: null, imagesByFormat: {}, reelVideo: null, ffmpegNote: null };

  if (heroAbs) media.heroVisualAbsPath = heroAbs;
  if (visualResult?.generatedByAi && heroAbs) media.pureAiImage = path.basename(heroAbs);

  const outputs = creation.outputs || {};
  const shouldRender = fmt => Boolean(outputs[fmt]) && (!targetFormat || targetFormat === fmt);

  if (shouldRender('visual_post')) {
    if (visualResult?.generatedByAi && media.pureAiImage) {
      media.imagesByFormat.visual_post = [{ file: media.pureAiImage, width: dim.width, height: dim.height, label: 'Gemini Image (Original)' }];
    } else {
      const vp = outputs.visual_post;
      const fname = `post-${ratioKey.replace(':', 'x')}.png`;
      await renderWithCustomLayout({
        customVnode: vp.layoutVnode,
        fallbackArgs: { tag: vp.badge || '', headline: vp.headline, body: vp.subline, stylePreset, tokens, brandName, websiteLabel },
        width: dim.width,
        height: dim.height,
        projectRoot,
        outPath: path.join(mediaOutDir, fname),
        heroUri,
        brandAssets
      });
      media.imagesByFormat.visual_post = [{ file: fname, width: dim.width, height: dim.height, label: dim.label }];
    }
  }

  if (shouldRender('visual_story')) {
    const storyDim = ASPECT_DIMENSIONS[creation.aspectRatio] || ASPECT_DIMENSIONS['9:16'];
    const frames = outputs.visual_story.frames || [];
    media.imagesByFormat.visual_story = [];
    for (let i = 0; i < frames.length; i++) {
      const fname = `story-${i + 1}.png`;
      await renderWithCustomLayout({
        customVnode: frames[i].layoutVnode,
        fallbackArgs: { tag: frames[i].kicker, headline: frames[i].headline, body: frames[i].body, stylePreset, tokens, brandName, websiteLabel },
        width: storyDim.width,
        height: storyDim.height,
        projectRoot,
        outPath: path.join(mediaOutDir, fname),
        heroUri: i === 0 ? heroUri : '',
        brandAssets
      });
      media.imagesByFormat.visual_story.push({ file: fname, width: storyDim.width, height: storyDim.height, label: `Story ${i + 1}` });
    }
  }

  if (shouldRender('carousel')) {
    const slides = outputs.carousel.slides || [];
    media.imagesByFormat.carousel = [];
    for (let i = 0; i < slides.length; i++) {
      const fname = `carousel-${i + 1}.png`;
      await renderWithCustomLayout({
        customVnode: slides[i].layoutVnode,
        fallbackArgs: { tag: slides[i].tag || `${i + 1}/${slides.length}`, headline: slides[i].headline, body: slides[i].body, stylePreset, tokens, brandName, websiteLabel },
        width: dim.width,
        height: dim.height,
        projectRoot,
        outPath: path.join(mediaOutDir, fname),
        heroUri: i === 0 || i === slides.length - 1 ? heroUri : '',
        brandAssets
      });
      media.imagesByFormat.carousel.push({ file: fname, width: dim.width, height: dim.height, label: `Slide ${i + 1}/${slides.length}` });
    }
  }

  if (shouldRender('blog_article')) {
    const coverDim = ASPECT_DIMENSIONS['16:9'];
    const b = outputs.blog_article;
    const fname = 'blog-cover.png';
    await renderWithCustomLayout({
      customVnode: b.coverLayoutVnode,
      fallbackArgs: { tag: 'JOURNAL', headline: b.title, body: b.excerpt, stylePreset, tokens, brandName, websiteLabel },
      width: coverDim.width,
      height: coverDim.height,
      projectRoot,
      outPath: path.join(mediaOutDir, fname),
      heroUri,
      brandAssets
    });
    media.imagesByFormat.blog_article = [{ file: fname, width: coverDim.width, height: coverDim.height, label: 'Blog Cover 16:9' }];
  }

  if (shouldRender('reel')) {
    const reelDim = ASPECT_DIMENSIONS['9:16'];
    const scenes = outputs.reel.scenes || [];
    media.imagesByFormat.reel = [];
    const absFiles = [];
    const durs = [];
    for (let i = 0; i < scenes.length; i++) {
      const fname = `reel-scene-${i + 1}.png`;
      const absPath = path.join(mediaOutDir, fname);
      await renderWithCustomLayout({
        customVnode: scenes[i].layoutVnode,
        fallbackArgs: { tag: scenes[i].tag, headline: scenes[i].onScreenText, body: scenes[i].voiceover, stylePreset, tokens, brandName, websiteLabel },
        width: reelDim.width,
        height: reelDim.height,
        projectRoot,
        outPath: absPath,
        heroUri: i === 0 || i === 2 ? heroUri : '',
        brandAssets
      });
      media.imagesByFormat.reel.push({ file: fname, width: reelDim.width, height: reelDim.height, label: `Scene ${i + 1}` });
      absFiles.push(absPath);
      durs.push(scenes[i].seconds || 3.5);
    }
    const mp4Path = path.join(mediaOutDir, 'reel_9x16.mp4');
    const mp4Res = await buildMotionMp4FromScenes(absFiles, durs, mp4Path);
    media.reelVideo = mp4Res.generated ? 'reel_9x16.mp4' : null;
    media.ffmpegNote = mp4Res.generated ? '9:16 MP4 rendered with FFmpeg ($0)' : mp4Res.reason;
  }

  return media;
}
