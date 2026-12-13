// SRS PDP-01: deterministic product facts and delivery estimates.
// Derived from fields every product has in both storage modes (id, name, category, sku, description),
// so the same product always shows the same brand, specs and highlights across resets.

const BRANDS = {
  Electronics: ['Voltline', 'Nimbus Audio', 'Arcwave', 'Pixelcraft'],
  Books: ['Lantern Press', 'Northfield Editions', 'Quarry House', 'Inkwell & Co.'],
  Home: ['Hearth & Grain', 'Stillroom', 'Oakmere', 'Linen Lane'],
  Toys: ['Brightbox', 'Tumble & Co.', 'Little Forge', 'Kitewood'],
  Fashion: ['Northline', 'Thread & Tide', 'Fieldworks', 'Common Stitch'],
  Sports: ['Summit Gear', 'Pacefield', 'Ironbark', 'Tidewater Sport'],
  Beauty: ['Glowhaus', 'Petal & Pine', 'Clearwell', 'Saltbloom'],
  Garden: ['Greenacre', 'Rootstock', 'Fernhill', 'Sunpatch']
};

const PROFILES = {
  Electronics: {
    highlights: ['12-month manufacturer warranty', 'USB-C charging and data', 'Firmware updates included'],
    specs: (n) => [['Connectivity', n % 2 ? 'Bluetooth 5.3, USB-C' : 'USB-C 3.2'], ['Battery life', `${8 + (n % 5) * 4} hours`], ['Weight', `${120 + (n * 37) % 380} g`], ['Warranty', '12 months']]
  },
  Books: {
    highlights: ['Paperback, printed on recycled paper', 'Includes worked examples and exercises', 'Free e-book code inside'],
    specs: (n) => [['Format', 'Paperback'], ['Pages', String(180 + (n * 23) % 260)], ['Language', 'English'], ['Publication year', String(2019 + (n % 7))]]
  },
  Home: {
    highlights: ['Designed for everyday use', 'Easy to clean', 'Ships in plastic-free packaging'],
    specs: (n) => [['Material', ['Stoneware', 'Bamboo', 'Cotton', 'Steel'][n % 4]], ['Dimensions', `${12 + n % 30} × ${10 + n % 20} × ${6 + n % 12} cm`], ['Weight', `${0.3 + (n % 9) / 10} kg`], ['Care', 'Hand wash recommended']]
  },
  Toys: {
    highlights: ['Safety tested to EN 71', 'No batteries required unless stated', 'Recommended for ages 6+'],
    specs: (n) => [['Recommended age', `${3 + (n % 4) * 2}+ years`], ['Pieces', String(20 + (n * 17) % 980)], ['Material', ['Wood', 'ABS plastic', 'Cardboard', 'Polyester'][n % 4]], ['Safety', 'EN 71 tested']]
  },
  Fashion: {
    highlights: ['Free size exchange within 30 days', 'Pre-washed to limit shrinkage', 'Machine washable at 30 °C'],
    specs: (n) => [['Material', ['100% cotton', 'Cotton blend', 'Merino wool', 'Recycled polyester'][n % 4]], ['Fit', ['Regular', 'Relaxed', 'Slim'][n % 3]], ['Care', 'Machine wash 30 °C'], ['Origin', ['Portugal', 'India', 'Vietnam'][n % 3]]]
  },
  Sports: {
    highlights: ['Tested by club coaches', 'Sweat- and weather-resistant', '1-year warranty'],
    specs: (n) => [['Material', ['Rubber', 'Aluminium', 'Nylon', 'EVA foam'][n % 4]], ['Weight', `${0.2 + (n % 12) / 4} kg`], ['Level', ['Beginner', 'Intermediate', 'Advanced'][n % 3]], ['Warranty', '12 months']]
  },
  Beauty: {
    highlights: ['Dermatologist tested', 'Vegan and cruelty-free', 'Fragrance-free formula'],
    specs: (n) => [['Volume', `${30 + (n % 6) * 20} ml`], ['Skin type', ['All', 'Dry', 'Oily', 'Sensitive'][n % 4]], ['Shelf life', `${6 + (n % 3) * 6} months after opening`], ['Origin', ['France', 'Korea', 'India'][n % 3]]]
  },
  Garden: {
    highlights: ['UV-stable outdoor materials', 'Tools-free assembly', '2-year guarantee'],
    specs: (n) => [['Material', ['Galvanised steel', 'FSC wood', 'Recycled plastic', 'Ash wood'][n % 4]], ['Dimensions', `${20 + n % 60} × ${15 + n % 30} cm`], ['Outdoor use', 'Yes'], ['Guarantee', '2 years']]
  }
};

const FALLBACK = { highlights: ['Quality checked before dispatch'], specs: () => [] };

export function productFacts(p) {
  const n = Number(p.id) || 0;
  const brands = BRANDS[p.category] || ['Vortex Basics'];
  const profile = PROFILES[p.category] || FALLBACK;
  return { brand: p.brand || brands[n % brands.length], highlights: profile.highlights, specs: profile.specs(n) };
}

/** Adds business days (Mon-Fri) to a date. */
export function addBusinessDays(from, days) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  let left = days;
  while (left > 0) { d.setDate(d.getDate() + 1); const wd = d.getDay(); if (wd !== 0 && wd !== 6) left--; }
  return d;
}

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
export const shortDate = d => DAY.format(d);

/**
 * Delivery windows per shipping method, counted in business days.
 * Orders placed after 14:00 local time dispatch the next business day.
 */
export function deliveryEstimates(now = new Date()) {
  const start = now.getHours() >= 14 ? addBusinessDays(now, 1) : now;
  const window = (min, max) => ({ from: addBusinessDays(start, min), to: addBusinessDays(start, max) });
  return {
    standard: window(5, 7),
    express: window(2, 3),
    nextday: window(1, 1),
    cutoffPassed: now.getHours() >= 14
  };
}

export function formatWindow(w) {
  return +w.from === +w.to ? shortDate(w.to) : `${shortDate(w.from)} – ${shortDate(w.to)}`;
}
