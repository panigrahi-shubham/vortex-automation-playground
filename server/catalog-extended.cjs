// SRS CAT-01: extended catalog (ids 41-208) and brands.
// Everything is deterministic by product id, so data is identical after every reset.
// Ids 1-40 are untouched; new names avoid the words older tests search for
// (keyboard, lamp, robot, webcam), so those searches still return exactly one product.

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
const brandFor = (id, category) => {
  const list = BRANDS[category] || ['Vortex Basics'];
  return list[id % list.length];
};

const EXTRA = {
  Electronics: ['Power Bank 20000mAh', 'Wireless Mouse', 'Monitor Stand', 'Charging Dock 3-in-1', 'Action Camera', 'Smart Plug (2-pack)',
    'E-Reader 6-inch', 'Desk Microphone', 'Gaming Headset', 'Wi-Fi 6 Router', 'Fitness Band', 'Tablet Stand', 'HDMI Cable 2m',
    'Portable Projector', 'Car Charger Dual USB', 'Mini Drone', 'Label Printer', 'Ring Light 10-inch'],
  Books: ['Exploratory Testing in Practice', 'Continuous Delivery Notes', 'Debugging by Design', 'The Flaky Test Field Manual',
    'Accessibility for Everyone', 'SQL for QA Engineers', 'Designing Test Data', 'Mobile App Testing Guide', 'Security Testing Basics',
    'Writing Great Bug Reports', 'Contract Testing Explained', 'Visual Regression Recipes', 'Release Engineering Primer',
    'Observability for Testers', 'Load Testing Cookbook', 'Test Strategy Canvas', 'Shift-Left Quality', 'The Code Review Book'],
  Home: ['Linen Napkins (4)', 'Cast Iron Skillet', 'Glass Storage Jars', 'Scented Candle Trio', 'Cotton Bath Towel', 'Stoneware Dinner Plate',
    'French Press 1L', 'Velvet Cushion Cover', 'Rattan Tray', 'Spice Rack', 'Teak Serving Board', 'Pour-Over Kettle', 'Jute Doormat',
    'Brass Candle Holder', 'Kitchen Scale', 'Herb Planter', 'Table Runner', 'Wine Glasses (2)'],
  Toys: ['Science Experiment Kit', 'Dinosaur Figures (6)', 'Marble Run', 'Stacking Rings', 'Kids Art Easel', 'Card Game Classics',
    'Bubble Machine', 'Toy Kitchen Set', 'Building Blocks 500', 'Wooden Abacus', 'Glow Stars', 'Finger Puppets (5)', 'Balance Bike',
    'Memory Match Game', 'Toy Drum Kit', 'Circuit Explorer Kit', 'Foam Rocket Launcher', 'Mini Doll House'],
  Fashion: ['Linen Shirt', 'Chino Trousers', 'Rain Jacket', 'Merino Sweater', 'Silk Scarf', 'Leather Wallet', 'Canvas Sneakers',
    'Puffer Vest', 'Polo Shirt', 'Cargo Shorts', 'Wool Overcoat', 'Ankle Boots', 'Sun Hat', 'Knit Cardigan', 'Yoga Leggings',
    'Crossbody Bag', 'Flannel Shirt', 'Swim Shorts'],
  Sports: ['Yoga Mat 6mm', 'Adjustable Dumbbells', 'Resistance Bands Set', 'Foam Roller', 'Jump Rope', 'Tennis Racket', 'Football Size 5',
    'Basketball', 'Cycling Helmet', 'Water Bottle 750ml', 'Gym Duffel Bag', 'Badminton Set', 'Table Tennis Paddles', 'Kettlebell 12kg',
    'Hiking Poles', 'Swim Goggles', 'Climbing Chalk Bag', 'Boxing Gloves', 'Pull-Up Bar', 'Running Belt', 'Cricket Bat', 'Golf Balls (12)',
    'Agility Ladder', 'Camping Hammock', 'Trail Running Vest', 'Sports Towel'],
  Beauty: ['Vitamin C Serum', 'Hydrating Face Cream', 'Clay Face Mask', 'Gentle Cleanser', 'SPF 50 Sunscreen', 'Lip Balm Trio',
    'Bamboo Hairbrush', 'Argan Hair Oil', 'Rose Water Toner', 'Body Lotion', 'Hand Cream', 'Charcoal Soap', 'Eye Cream', 'Shampoo Bar',
    'Conditioner Bar', 'Makeup Brush Set', 'Nail Care Kit', 'Jade Facial Roller', 'Exfoliating Scrub', 'Night Repair Oil', 'Aloe Vera Gel',
    'Dry Shampoo', 'Beard Oil', 'Perfume Rollerball', 'Cotton Pads (100)', 'Travel Toiletry Bag'],
  Garden: ['Pruning Shears', 'Garden Hose 15m', 'Raised Bed Kit', 'Seed Starter Tray', 'Watering Can 5L', 'Compost Bin', 'Bird Feeder',
    'Garden Gloves', 'Solar String Lights', 'Hand Trowel', 'Herb Seed Collection', 'Patio Chair', 'Plant Food 1L', 'Rain Gauge',
    'Garden Kneeler', 'Hanging Planter', 'Lawn Sprinkler', 'Wheelbarrow', 'Leaf Rake', 'Hedge Trimmer', 'Potting Soil 20L',
    'Outdoor Thermometer', 'Trellis Panel', 'Insect Hotel', 'Garden Twine', 'Stepping Stones (4)']
};

// price ranges per category, in dollars
const RANGE = { Electronics: [14, 240], Books: [12, 45], Home: [9, 90], Toys: [8, 80], Fashion: [12, 160], Sports: [8, 150], Beauty: [6, 60], Garden: [5, 130] };

/** Low-stock rule for the extended range: every 11th id has 3-5 units (SRS PDP-05). */
function extendedStock(n) {
  if (n % 7 === 0) return 0;
  if (n % 9 === 0) return 2;
  if (n % 11 === 0) return 3 + (n % 3);
  return 20 + ((n * 13) % 40);
}

function priceFor(n, cat) {
  const [min, max] = RANGE[cat];
  const whole = min + ((n * 7919) % (max - min));
  return whole + [0.99, 0.5, 0.25, 0.75][n % 4];
}

function fashionVariants(name) {
  if (/Sneakers|Boots/.test(name)) return { size: ['7', '8', '9', '10', '11'], color: ['Black', 'Navy', 'Sand'] };
  if (/Wallet|Scarf|Bag|Hat/.test(name)) return { size: ['One size'], color: ['Black', 'Tan', 'Olive'] };
  return { size: ['S', 'M', 'L', 'XL'], color: ['Black', 'Navy', 'Sand'] };
}

/** Products 41..208: the five original categories get 18 more each, the three new ones 26 each. */
function extendedProducts(categories, startId) {
  const out = [];
  let id = startId;
  const longest = Math.max(...categories.map(c => (EXTRA[c] || []).length));
  for (let round = 0; round < longest; round++) {
    for (const cat of categories) {
      const name = (EXTRA[cat] || [])[round];
      if (!name) continue;
      const n = id++;
      const price = priceFor(n, cat);
      const p = {
        id: n,
        sku: `SL-${cat.slice(0, 3).toUpperCase()}-${String(n).padStart(3, '0')}`,
        name,
        category: cat,
        brand: brandFor(round + 1, cat), // position in the category, so brands spread evenly
        price,
        stock: extendedStock(n),
        rating: 0,
        reviewCount: 0,
        description: `${name} from the Vortex ${cat} range. Stable data across resets keeps your tests deterministic.`,
        createdAt: new Date(Date.UTC(2026, 0, 1 + n)).toISOString(),
        onSale: n % 6 === 0,
        variants: cat === 'Fashion' ? fashionVariants(name) : null
      };
      if (p.onSale) p.originalPrice = +(price * 1.25).toFixed(2);
      out.push(p);
    }
  }
  return out;
}

/** One to three reviews per extended product, ratings 2-5, wording matched to the stars. */
function extendedReviews(products, startId) {
  const authors = ['nadia_r', 'omar_h', 'chen_l', 'sofia_m', 'raj_p', 'ella_b'];
  const texts = {
    2: ['Disappointing', 'Did not live up to the photos. Returning it.'],
    3: ['It is okay', 'Works, but there are better options at this price.'],
    4: ['Good buy', 'Solid quality and quick delivery.'],
    5: ['Fantastic', 'Exactly what I needed. Five stars.']
  };
  const r = [];
  let id = startId;
  for (const p of products) {
    const count = 1 + (p.id % 3);
    for (let k = 0; k < count; k++) {
      const rating = 2 + ((p.id * 3 + k * 5) % 4);
      const [title, body] = texts[rating];
      r.push({ id: id++, productId: p.id, username: authors[(p.id + k) % authors.length], rating, title, body,
        createdAt: new Date(Date.UTC(2026, 3, 1 + (p.id % 28), 8 + k)).toISOString() });
    }
  }
  return r;
}

module.exports = { BRANDS, brandFor, extendedProducts, extendedReviews };
