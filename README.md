# AI Brand Studio

A lightweight, **Docker-based**, budget-capped creative content & visual studio designed for **brand-consistent multi-format generation** with a **single-operator human-in-the-loop (HITL) audit UI**.

Instead of paying `$120–$300+/mo` for rigid SaaS subscriptions or forcing every post into a single template, **AI Brand Studio** combines:
- **Zero-Cost Local Composition (`$0`):** Dynamic AI-authored Satori flexbox layouts rendered to crisp PNGs (`Epilogue`, `Instrument Serif`, `Poppins`) plus `FFmpeg` `9:16` MP4 motion reels.
- **Pay-Per-Use Multi-Reference Image Generation:** Optional **Gemini Image** (`gemini-3.1-flash-image` / Nano Banana) support that preserves exact product packaging across uploaded moodboards and reference shots (`~$0.039/image`).
- **Hard Monthly Budget Guard:** Blocks any paid LLM or image request once `MAX_MONTHLY_USD` is reached.
- **Brand Brain & Catalog Grounding:** Reads your entire brand identity, visual design system, forbidden compliance terms, shipping/business facts, and product/bundle catalog from `brand/`.
- **Single-Operator Workspace:** Conversational prompt + follow-up refinement chat, multi-format selector (`Instagram Post`, `Story`, `Carousel`, `Motion Reel MP4`, `Blog`, `Email`), **Side-by-Side Source Packaging Comparison Lightbox** to spot subtle label/pack-size drift before export, Compliance Lint gate, and History/Archive queue.

---

## Architecture

```
brand/brand-truth.json + brand/products-catalog.json
          │
          ▼
[Chat Instructions + Reference Images + Format/Size/Style]
          │
          ├─► LLM Engine (Gemini / OpenAI / Anthropic / $0 Offline)
          │       └─ Writes copy + bespoke per-slide Satori layout trees
          │
          ├─► Visual Engine ($0 Local Studio OR Gemini Reference Image)
          │       └─ Renders PNGs (1:1, 4:5, 9:16, 16:9) + FFmpeg MP4
          │
          ▼
[Compliance Lint & Cost Guard] ─► [Operator Audit UI + Lightbox] ─► data/exports/
```

---

## Quick Start (Docker — Recommended)

1. **Clone & configure environment:**
   ```bash
   git clone https://github.com/MrNaeimi/ai-brand-studio.git
   cd ai-brand-studio
   cp .env.example .env
   ```
   *(Leave `.env` as `LLM_PROVIDER=offline` to test everything at `$0`, or add `LLM_PROVIDER=gemini` and `GEMINI_API_KEY=...` for live AI generation.)*

2. **Start with Docker Compose:**
   ```bash
   docker compose up -d --build
   ```

3. **Open the Studio UI:**
   Open [http://localhost:3100](http://localhost:3100) in your browser.

---

## Customize for Your Own Brand

1. Edit [`brand/brand-truth.json`](brand/brand-truth.json) to define your:
   - Brand name, origin, ethos, target audience, and business facts (e.g., free shipping threshold)
   - Visual Design System colors, typography (`Epilogue`, `Instrument Serif`, `Poppins`), and photography art direction
   - Forbidden compliance/regulatory claims (`forbiddenComplianceTerms`)
2. Edit [`brand/products-catalog.json`](brand/products-catalog.json) or import directly from any public Shopify store:
   ```bash
   npm run import:shopify -- https://your-store.com
   ```
3. Drop your logo (`brand/assets/brand-wordmark.png`) and product photos in `brand/assets/products/`.

---

## Local Development & Tests

Requires Node.js 22+:

```bash
npm install
npm test
npm start
```

All generated files, audit logs, and approved export bundles are stored in `./data/`.

## License

MIT — see [LICENSE](LICENSE).
