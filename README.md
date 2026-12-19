# Opptra Discount Engine — Base Implementation

This is the base implementation for the Opptra FDE Intern assignment.
Fork this repo, complete the tasks in the assignment brief, and submit your GitHub link + Loom.

## Running locally

```bash
npm install
npm run dev
```

Open http://localhost:5173

Run `npm test` for the parser and discount tests. They use Node's built-in test
runner and mock the provider, so no key or live quota is needed.
Run `npm run test:browser` with Google Chrome installed to build the production
app and test the confirmation, discard, upload and recalculation flows locally.

## Create a rule in plain English

1. Create a key for a free-tier project in [Google AI Studio](https://aistudio.google.com/apikey).
2. Copy `.env.example` to `.env.local` if it does not exist. Set `GEMINI_API_KEY`
   there. Keep the key out of the browser, screenshots and source control. Never
   give it a `VITE_` prefix.
3. Start or restart `npm run dev`. Load the original sample rules and cart and
   calculate once. The payable amount should be Rs.5,932.
4. Enter one sentence and click **Parse Rule**. Check the preview. **Discard**
   keeps the current rules and total. **Confirm & Add Rule** appends a rule and
   immediately recalculates any loaded cart. Uploading a new rules CSV replaces
   the active rules. Refreshing clears the session.

If Node reports `UNABLE_TO_VERIFY_LEAF_SIGNATURE` on a machine that trusts
Google's certificate through Windows, use Node 24 with the system trust store.
Run `node --use-system-ca ./node_modules/vite/bin/vite.js --host 127.0.0.1 --port 38103`
and open the URL printed by Vite. Keep TLS verification enabled.

Try each example independently with the original CSVs.

| Input | Expected preview or question |
| --- | --- |
| 20% off for Natura Casa brand, stackable with other offers | Brand, Natura Casa, 20%, stackable |
| Rs.100 flat discount on all Flipkart items | Platform, Flipkart, Rs.100, non-stackable |
| 10% off if cart value is more than Rs.5,000 | Cart, 10%, minimum Rs.5,000. Confirming gives Rs.5,339. |
| Give a discount for big orders | Ask for the missing percentage and minimum. No rule is added. |

The assignment uses a non-stackable default when stacking is omitted. The
preview shows this choice. The engine has one inclusive minimum, so the phrase
"more than Rs.5,000" maps to Rs.5,000 or more. Enter amounts in digits and use
the exact brand or platform name. Provide a percentage and an explicit minimum
for cart rules. Leave out sensitive information.

The browser posts only the sentence to `/api/parse-rule`. The server sends
the text and extraction instructions to Gemini 3.5 Flash-Lite using a JSON schema
generated from Zod. Validation runs on the server and again before preview.
The application assigns the ID. Only the existing engine calculates prices.
Invalid output, timeouts and quota errors leave the rules unchanged.
The service uses [Gemini free-tier quotas](https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite)
when the configured project is on that tier.

## Deploying

```bash
npm run build
```

For natural language rules, deploy the repository to Vercel with the Vite
preset and set `GEMINI_API_KEY` as a server environment variable before deploying.
The function in `api/parse-rule.js` handles the same route as the local Vite
middleware. A static-only `dist/` deployment supports CSV and PDF uploads but
cannot parse natural language rules.
For a public deployment, configure host-level request limits to protect the
project's quota. The endpoint handles provider rate limits but has no sign-in.
The live deployment URL must be in your README before submission.

## How to use

1. Upload `sample-data/rules.csv` as the discount rules input
2. Upload `sample-data/cart.csv` as the cart input
3. Click **Calculate Discounts**

To try a cart offer, keep the same cart and upload `sample-data/rules-with-cart.csv` instead.
Click **Calculate Discounts** again. The six item prices stay the same.

## Upload a PDF cart

Load `sample-data/rules-with-cart.csv`, then choose `sample-data/cart.pdf` in
**Cart Items**. Its two pages contain the same six items as the original CSV.
The PDF replaces the current cart and recalculates immediately using all active
rules. Expect Rs.5,932 after item discounts and Rs.5,339 after the cart offer.
CSV uploads still use the **Calculate Discounts** button.

PDF.js runs locally in a browser worker, loaded only for PDF uploads. No file
or extracted text is sent to the rule API. The parser groups selectable text
by baseline, sorts it left to right, and uses the positions of the four column
headings to assign fragments to cells. This keeps multi-word names together.

- Use **Product**, **Brand**, **Platform**, **Base Price**, in that order, with
  separate, aligned columns and one line per item. Keep the first header on
  page one. Repeat it on later pages or keep the same column positions.
- Headings and order details above the table are skipped. Prices are in rupees.
  Plain numbers, ₹, Rs., INR, and Indian or international comma grouping are
  supported. Zero is valid. Decimal amounts round to the nearest whole rupee.
- Rows are numbered `ITEM-01`, `ITEM-02`, and so on across all pages. A missing
  field or invalid price rejects the entire PDF and reports the page and row.
  The previous cart and results remain available.
- Image-only scans, password-protected files, rotated or wrapped rows and
  tables flattened into one text run without column positions are unsupported.
  Use the CSV option if the columns do not align. There is no OCR.

## Project structure

```
src/
  engine/
    discountEngine.js   ← pure discount logic (no UI)
    csvParser.js        ← CSV → typed objects
    pdfParser.js        ← PDF text positions → validated cart items
  components/
    FileUploader.jsx    ← rules CSV and cart CSV/PDF inputs
    DataTable.jsx       ← reusable table
    ErrorBanner.jsx     ← parse error display
  App.jsx               ← main UI + state
  main.jsx              ← entry point

sample-data/
  rules.csv             ← sample discount rules
  cart.csv              ← sample cart items
  cart.pdf              ← same items in a two-page PDF
```

## CSV formats

**rules.csv**

| Column     | Type              | Example          |
|------------|-------------------|------------------|
| rule_id    | string            | RULE-01          |
| scope      | brand \| platform \| cart | platform |
| applies_to | string            | Amazon India     |
| type       | percentage \| flat| percentage       |
| value      | number            | 15               |
| stackable  | true \| false     | false            |
| min_cart_value | number, required for cart rules only | 4000 |

The original six-column file still works for item rules. For a mixed file, add
`min_cart_value` to the header and leave that field empty on item rows. Cart rules
cover the whole cart. Leave `applies_to` blank or use `all`, `entire cart` or `*`.
Incompatible conditions are rejected. For duplicate rule IDs the parser keeps
the first valid row and reports later duplicates.

```csv
rule_id,scope,applies_to,type,value,stackable,min_cart_value
RULE-01,platform,Amazon India,percentage,15,false,
RULE-04,cart,,percentage,10,false,4000
```

Cart offers require a percentage and a non-negative minimum in rupees. Use `0`
for no minimum. Use plain decimal numbers without currency signs or thousands
separators. Discounts must be positive and percentages cannot exceed 100.
The parser reports invalid rows and keeps valid ones.

**cart.csv**

| Column     | Type   | Example      |
|------------|--------|--------------|
| item_id    | string | ITEM-01      |
| product    | string | Cushion Cover|
| brand      | string | Natura Casa  |
| platform   | string | Amazon India |
| base_price | number | 1299         |

## Discount logic

- When multiple non-stackable rules match an item, the one giving the **largest saving in rupees** is applied.
- Rules marked `stackable: true` apply **on top of** the winning non-stackable rule.
- If no rules match, the base price is returned with a "No offers available" note.

### Cart discounts

1. Add the final item prices to get the subtotal after item discounts.
2. Check every cart rule against that same subtotal. A rule qualifies when
   `subtotal >= min_cart_value`. Later offers keep their eligibility even if the
   balance drops below their minimum.
3. **Multiple-offer assumption** — use the item policy again at cart level.
   Take the eligible non-stackable offer with the largest rounded rupee saving.
   The first CSV row wins a tie. Then apply each eligible stackable offer in CSV
   order to the remaining balance. If all offers stack, start with the subtotal.
4. Show the combined cart saving separately from item prices and explanations.
   With no qualifying offer, the summary omits the offer row and the customer
   pays the subtotal.

### Rounding and price limits

The engine uses whole rupees. It rounds the input price, each percentage saving
before subtraction, and the final item price using `Math.round`. For example,
10% of Rs.105 saves Rs.10.50, rounded to Rs.11, leaving Rs.94. Flat item discounts
keep their entered value until the final item price is rounded. Each saving is
capped at the remaining balance, so a discount can bring the price down to zero.

## Expected results for the sample data

| Item    | Base Price | Final Price | Reasoning                              |
|---------|-----------|-------------|----------------------------------------|
| ITEM-01 | Rs.1,299  | Rs.1,104    | Platform offer: 15% off (beats Rs.150) |
| ITEM-02 | Rs.849    | Rs.629      | Brand offer: Rs.150 off + Platform 10% |
| ITEM-03 | Rs.599    | Rs.509      | Platform offer: 15% off                |
| ITEM-04 | Rs.2,499  | Rs.2,499    | No offers available                    |
| ITEM-05 | Rs.449    | Rs.382      | Platform offer: 15% off                |
| ITEM-06 | Rs.899    | Rs.809      | Platform offer: 10% off                |

The original sample totals Rs.6,594 before offers and Rs.5,932 after item discounts.
With `rules-with-cart.csv`, the subtotal meets the assignment's Rs.4,000 minimum. The 10% cart
offer saves Rs.593 (rounded from Rs.593.20), leaving **Rs.5,339 payable**.
