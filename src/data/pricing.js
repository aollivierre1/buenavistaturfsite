// Pallet math, prices and delivery zones for the sod calculator.
//
// sqftPerPallet is 500, stated by Alfredo on 2026-12-28 (replaces 590).
//
// Rates are the 2027 Retail Customer Price Schedule (new retail customers),
// effective 2027-01-01. farm = picked up at the farm, delivered = DFW Metro.
// Each [perSqFt, perPallet] pair must stay perPallet = perSqFt * 500.
//
// Setting a grass's entry to null hides its price everywhere - the grass page,
// the calculator and the Product schema all check for it.
export const pricing = {
  sqftPerPallet: 500,
  wasteBuffer: 0.07,      // original site offered 5–10%; 7% sits mid-range
  currency: 'USD',
  palletFee: 20,
  dropCharge: 300,
  rates: {
    'bermuda-419':  { farm: { perSqFt: 0.51, perPallet: 255 }, delivered: { perSqFt: 0.67, perPallet: 335 } },
    'celebration':  { farm: { perSqFt: 0.59, perPallet: 295 }, delivered: { perSqFt: 0.62, perPallet: 310 } },
    'ironcutter':   { farm: { perSqFt: 0.79, perPallet: 395 }, delivered: { perSqFt: 1.00, perPallet: 500 } },
    'st-augustine': { farm: { perSqFt: 1.40, perPallet: 700 }, delivered: { perSqFt: 1.76, perPallet: 880 } },
    'tahoma-31':    { farm: { perSqFt: 0.68, perPallet: 340 }, delivered: { perSqFt: 0.90, perPallet: 450 } },
    'zeon-zoysia':  { farm: { perSqFt: 1.39, perPallet: 695 }, delivered: { perSqFt: 1.93, perPallet: 965 } },
  },
  deliveryZones: [
    { id: 'farm-pickup', label: 'Pick up at the farm', note: 'No delivery charge' },
    { id: 'zone-1', label: 'Within 30 miles of a farm', note: '' },
    { id: 'zone-2', label: '30–60 miles', note: '' },
    { id: 'zone-3', label: '60+ miles / outside DFW', note: 'Quoted individually' },
  ],
};

// null for a grass with no published price, so callers can test one thing.
export const priceFor = (slug) => pricing.rates[slug] || null;

// Money for display. Whole dollars where the cents are zero, because
// "$810" reads as a price and "$810.00" reads as an invoice.
export const money = (n) =>
  '$' + Number(n).toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2,
    maximumFractionDigits: 2,
  });
