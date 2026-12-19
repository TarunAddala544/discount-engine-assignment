# Opptra Discount Engine

**[Live demo on Vercel](https://discount-engine-assignment-sigma.vercel.app/)**

This React app resolves competing brand, platform and cart discounts at checkout. It explains each item’s final price and shows cart savings separately.

## Try the sample cart

Upload [rules-with-cart.csv](sample-data/rules-with-cart.csv) under **Discount Rules**, then [cart.pdf](sample-data/cart.pdf) under **Cart Items**. PDF imports recalculate automatically. Alternatively, upload [cart.csv](sample-data/cart.csv) and click **Calculate Discounts**.

| Checkout stage | Amount |
| --- | ---: |
| Original prices | ₹6,594 |
| Subtotal after item discounts | ₹5,932 |
| 10% cart discount at a ₹4,000 minimum | −₹593 |
| **Final payable** | **₹5,339** |

With [item-only rules](sample-data/rules.csv), the same six items cost ₹5,932.

## Run locally

1. With Node.js 24 and npm, run `npm ci` from the repository root.
2. For natural language rules, copy [.env.example](.env.example) to `.env.local` and set `GEMINI_API_KEY`. Skip this step for CSV and PDF pricing.
3. Run `npm run dev` and open the URL printed by Vite.

## Architecture and data flow

[App.jsx](src/App.jsx) holds the active rules and cart in React state. Refreshing clears the session. Loading a new rules CSV replaces the active rules and clears pending drafts.

| Input | Processing | Output |
| --- | --- | --- |
| Cart or rules CSV | [PapaParse adapter](src/engine/csvParser.js) normalizes headers and validates rows | `CartItem[]` or `DiscountRule[]` |
| Cart PDF | [PDF.js adapter](src/engine/pdfParser.js) groups text by baseline and uses header positions to reconstruct cells | `CartItem[]` |
| One English offer | [Vercel function](api/parse-rule.js) calls [Gemini 3.5 Flash-Lite](server/gemini.js) with a JSON schema | A rule draft or a clarification request |

CSV supplies item IDs. PDF import generates them across pages and preserves multi-word names. Both feed the [pricing engine](src/engine/discountEngine.js) the same `CartItem` fields — `itemId`, `product`, `brand`, `platform` and `basePrice`.

**Gemini extracts intent. JavaScript calculates prices.** Model interpretations can vary, so the server and browser [validate the draft](src/rules/ruleDraft.js) with Zod and check it against the sentence. **Confirm & Add Rule** recalculates the cart. **Discard** leaves it unchanged. Pricing stays deterministic because pure functions apply fixed arithmetic and tie-breaking rules to the same ordered inputs.

## Pricing assumptions and edge cases

- `processCart` matches brand and platform names case-insensitively. The non-stackable offer with the largest rupee saving wins. Input order breaks ties. Stackable offers apply sequentially to the remaining balance.
- `applyCartDiscounts` checks every minimum against the same post-item subtotal. Equality qualifies. Cart offers use the same selection policy and support percentages only.
- Discounts must be positive and percentages cannot exceed 100%. Each percentage saving rounds to the nearest rupee before subtraction. Flat item offers retain decimals until final price rounding. Savings cannot exceed the remaining balance.
- Row-level CSV errors preserve valid rows. A failed PDF import preserves the current cart. PDF tables need aligned, single-line rows with selectable text. There is no OCR.
- English rules require amounts in digits. Omitted stacking defaults to **No**. Unusual phrasing may require clarification.

## Security and deployment

Cart files stay in the browser. Only the rule description goes to `POST /api/parse-rule`. Keep `GEMINI_API_KEY` server-side in Vercel and out of Git. Never use a `VITE_` prefix. The endpoint handles provider rate limits but has no authentication or independent quota.

## Verification

| Command | Purpose |
| --- | --- |
| `npm test` | Node tests for pricing, parsers, validation and mocked provider errors |
| `npm run test:browser` | Build the app, then test uploads, confirmation and discard with Playwright Core and installed Chrome |
| `npm run build` | Create the production frontend in `dist/` |

Automated tests mock Gemini and require no API key.
