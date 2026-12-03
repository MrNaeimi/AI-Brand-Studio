---
name: ai-brand-studio
description: Generate on-brand e-commerce social posts, multi-slide carousels, 9:16 MP4 motion reels, blog drafts, and emails using local Satori + Resvg + FFmpeg rendering, Shopify catalog import, and compliance linting. Source & Docker web UI at https://github.com/MrNaeimi/ai-brand-studio.
---

# AI Brand Studio Skill

Turn any e-commerce product catalog and brand identity into crisp, brand-consistent marketing assets directly from your AI coding agent — at `$0` locally (or optionally with Gemini/OpenAI/Anthropic keys).

Open-source repository (including the full Docker HITL web UI):
- https://github.com/MrNaeimi/ai-brand-studio

## Prerequisites (Buyer / Local Machine)

This skill runs Node.js scripts locally on the user's machine:
1. **Node.js `>= 22`** (`node -v`)
2. **Install Node dependencies once** inside the skill directory:
   ```bash
   npm install
   ```
   *(Installs `satori`, `@resvg/resvg-js`, and `@fontsource/*` webfont packages locally.)*
3. **FFmpeg** (optional — only needed when generating `reel` `9:16` MP4 videos; all PNG visuals, carousels, blog covers, and copy render without FFmpeg).
4. **LLM / Image API keys (optional):**
   - Works completely **free (`$0`)** in `offline` mode OR when you (the host AI agent) author copy + Satori `layoutVnode` JSON directly and pass it to `render`.
   - Set `GEMINI_API_KEY` (or `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`) only if calling `--mode auto` or `--image-mode gemini_image`.

---

## Quick Workflow for AI Agents

### Step 1: Inspect Brand Identity & Products
Read the brand colors, typography tokens, forbidden compliance terms, and available product handles first:

```bash
node scripts/studio-cli.mjs info
```

To import a live public Shopify storefront catalog into `brand/products-catalog.json` + download product images:

```bash
node scripts/import-shopify.mjs https://your-shopify-store.com
```

Customize `brand/brand-truth.json` with the user's brand name, palette, target audience, shipping threshold, and `forbiddenComplianceTerms` before generating client assets.

---

### Step 2A: Generate & Render Directly (`generate`)
Run the built-in generator (uses `$0` offline templates by default, or `--mode auto` if `GEMINI_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` is configured):

```bash
node scripts/studio-cli.mjs generate \
  --prompt "Launch campaign highlighting fragrance-free daily barrier care" \
  --formats visual_post,carousel,reel \
  --aspect 4:5 \
  --style editorial_minimal \
  --slides 4 \
  --products calm-moisture-drops \
  --out ./output/launch-kit
```

**Supported flags:**
- `--formats`: comma-separated subset of `visual_post`, `visual_story`, `carousel`, `reel`, `blog_article`, `email`
- `--aspect`: `1:1` (`1080x1080`), `4:5` (`1080x1350`), `9:16` (`1080x1920`), `16:9` (`1200x675`)
- `--style`: `editorial_minimal`, `warm_organic`, `studio_clean`, `bold_contrast`, `custom_chat`
- `--slides`: slide count for `carousel`, `3–7` (default `4`)
- `--products`: comma-separated handles or IDs from `brand/products-catalog.json`
- `--keywords` + `--enforce-keywords`: enforce target SEO/social keywords in compliance check
- `--mode`: `offline` (default `$0`) or `auto`
- `--image-mode`: `product_only` (default `$0` local composition) or `gemini_image`
- `--ref`: optional path to a custom moodboard or product photo
- `--brand-dir`: custom brand folder path (defaults to `./brand`)
- `--out`: target directory for rendered PNGs, `reel_9x16.mp4`, and `creation.json`

---

### Step 2B: Agent-Authored Bespoke Layouts at `$0` (`render`)
Because you are an AI agent, you can write bespoke high-craft copy and Satori-compatible flexbox `layoutVnode` trees directly into a JSON file and render them at `$0` with full compliance checking:

```bash
node scripts/studio-cli.mjs render \
  --input ./output/my-payload.json \
  --aspect 4:5 \
  --products calm-moisture-drops \
  --out ./output/custom-run
```

**Expected `payload.json` shape:**
```json
{
  "aspectRatio": "4:5",
  "stylePreset": "editorial_minimal",
  "keywords": ["barrier care"],
  "enforceKeywords": true,
  "outputs": {
    "visual_post": {
      "badge": "DAILY RITUAL",
      "headline": "Calm hydration, zero filler.",
      "subline": "Plant-derived moisture formulated for sensitive skin.",
      "caption": "Morning & evening barrier care without heavy oils."
    },
    "carousel": {
      "caption": "Swipe through the 4-step minimal routine.",
      "slides": [
        { "tag": "01 / WHY", "headline": "Why simplicity works", "body": "Fewer actives mean calmer skin." },
        { "tag": "02 / FORMULA", "headline": "Fragrance-free", "body": "Gentle enough for daily application." }
      ]
    }
  }
}
```
*(Optional: add `"layoutVnode": { "type": "div", "props": { "style": { "display": "flex", ... }, "children": [...] } }` to any slide, post, story frame, reel scene, or blog cover; any node without `layoutVnode` falls back cleanly to the built-in editorial layout engine.)*

When authoring custom `layoutVnode` trees for Satori:
- Every container with multiple children must declare `display: "flex"`.
- Supported fonts bundled locally: `"Epilogue"`, `"Instrument Serif"`, `"Poppins"`.
- Use token `"__HERO_IMAGE__"` as `img.props.src` to embed the selected product photo automatically.

---

### Step 3: Verify Compliance Output & Deliver Files
Both `generate` and `render` print a JSON report to stdout and save `creation.json` in `--out`:
- Check `"ok": true` and inspect `compliance.errors` and `compliance.warnings`.
- If any `COMPLIANCE_TERM_BLOCKED` error appears, rewrite the copy using the suggested compliant alternative and re-run `render`.
- Share the rendered PNG paths, `reel_9x16.mp4` (if FFmpeg is installed), and captions from `creation.json` with the user.
