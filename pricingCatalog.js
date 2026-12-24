import fs from 'node:fs';

/**
 * Read-only pricing catalogue helper (single source of truth).
 * AI agents can look up approved packages but can NEVER alter prices or invent discounts.
 */
export function loadPricingCatalog(configPath = './config/pricing.catalog.json') {
  const catalog = JSON.parse(fs.readFileSync(configPath, 'utf8'));

  const deepFreeze = (obj) => {
    if (obj && typeof obj === 'object') {
      Object.freeze(obj);
      for (const val of Object.values(obj)) deepFreeze(val);
    }
    return obj;
  };
  deepFreeze(catalog);

  return {
    version: catalog.version,
    list: () => catalog.packages,
    getBySku: (sku) => catalog.packages.find((p) => p.sku === sku) || null,
    assertApprovedPrice(sku, quotedPriceUsd) {
      const pkg = catalog.packages.find((p) => p.sku === sku);
      if (!pkg) throw new Error(`UNAPPROVED_SKU: "${sku}" does not exist in pricing.catalog.json`);
      if (Number(quotedPriceUsd) !== Number(pkg.priceUsd)) {
        throw new Error(
          `UNAPPROVED_PRICE: SKU "${sku}" must be $${pkg.priceUsd}, attempted $${quotedPriceUsd} (discounts require human approval)`
        );
      }
      return pkg;
    }
  };
}
