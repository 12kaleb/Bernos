export type ClothingCategory = 'ALL' | 'OUTERWEAR' | 'TOPS' | 'BOTTOMS';

export type FitProfile = 'REGULAR' | 'RELAXED' | 'BOXY' | 'OVERSIZED';

export type ModelGender = 'MEN' | 'WOMEN';

export type FitSlotCategory = Exclude<ClothingCategory, 'ALL'>;

export type GarmentSilhouette =
  | 'pullover-hoodie'
  | 'zip-hoodie'
  | 'overshirt'
  | 'tee'
  | 'longsleeve'
  | 'cargo'
  | 'sweatpant';

export interface GarmentVisualTone {
  base: string;
  shade: string;
  accent: string;
}

export interface ProductColorVariant {
  id: string;
  name: string;
  hex: string;
  image?: string;
  stock?: number;
  sizeStock?: Record<string, number>;
}

export interface ProductItem {
  id: string;
  sku: string;
  name: string;
  price: string;
  specs: string;
  image: string;
  alt: string;
  category: FitSlotCategory;
  sizes: string[];
  description: string;
  fabric: string;
  fit: string;
  fitProfile: FitProfile;
  modelNote: string;
  craftDetails: string[];
  colorway: string;
  care: string;
  silhouette: GarmentSilhouette;
  visualTone: GarmentVisualTone;
  galleryImages?: string[];
  colorVariants?: ProductColorVariant[];
  stock?: number;
  sizeStock?: Record<string, number>;
  isExclusive?: boolean;
}

export interface BagEntry {
  productId: string;
  size: string;
  quantity: number;
  bundleId?: string;
  colorVariantId?: string;
  colorName?: string;
}

export function getFitDiscountRate(distinctSlotCount: number): number {
  if (distinctSlotCount >= 3) return 0.15;
  if (distinctSlotCount === 2) return 0.1;
  return 0;
}

export function emailToMemberKey(email: string): string {
  const normalized = email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 128);
  return normalized || 'member';
}

export const DROP_SECTION = {
  heading: 'THE LATEST ROTATION',
  subheading: '001—003 / THE EVERYDAY UNIFORM',
  products: [
    {
      id: 'signature-hoodie',
      sku: '001',
      name: 'SIGNATURE HOODIE',
      price: '$95',
      specs: 'Washed black / 480 GSM',
      image: '/images/product-hoodie.png',
      alt: 'Bernos Signature Hoodie in washed black 480 GSM heavyweight fleece',
      category: 'OUTERWEAR',
      sizes: ['S', 'M', 'L', 'XL'],
      description:
        'Cut from 480 GSM brushed loopback cotton fleece and enzyme-washed for a lived-in charcoal patina. Finished with a double-layered hood, dropped shoulders, and tonal chest embroidery.',
      fabric: '100% Combed Cotton Fleece (480 GSM)',
      fit: 'Boxy, slightly cropped with dropped shoulders',
      fitProfile: 'BOXY',
      modelNote: 'Model is 6\'1" wearing size L for an effortless boxy drape.',
      craftDetails: [
        'Double-layered structured hood with zero drawcord clutter',
        'Enzyme garment-washed for faded charcoal seams',
        'High-density 2x2 ribbed cuffs and waist hem',
      ],
      colorway: 'Washed Black',
      care: 'Machine wash cold inside out, hang dry',
      silhouette: 'pullover-hoodie',
      visualTone: { base: '#252628', shade: '#17181A', accent: '#3B3D42' },
      colorVariants: [
        {
          id: 'washed-black',
          name: 'Washed Black',
          hex: '#252628',
          image: '/images/product-hoodie.png',
          stock: 14,
          sizeStock: { S: 3, M: 5, L: 4, XL: 2 },
        },
        {
          id: 'charcoal-wash',
          name: 'Charcoal Wash',
          hex: '#4A4D52',
          stock: 10,
          sizeStock: { S: 2, M: 3, L: 3, XL: 2 },
        },
      ],
      stock: 24,
    },
    {
      id: 'everyday-tee',
      sku: '002',
      name: 'EVERYDAY TEE',
      price: '$45',
      specs: 'Bone / 260 GSM',
      image: '/images/product-tee.png',
      alt: 'Bernos Everyday Tee in bone 260 GSM heavyweight cotton with chest emblem',
      category: 'TOPS',
      sizes: ['S', 'M', 'L', 'XL'],
      description:
        'An everyday uniform anchor built from dry-hand 260 GSM jersey that holds its architectural drape. Detailed with a high-density ribbed collar and screenprinted Bernos chest mark.',
      fabric: '100% Heavyweight Dry-Hand Cotton (260 GSM)',
      fit: 'Relaxed boxy silhouette',
      fitProfile: 'BOXY',
      modelNote: 'True to size for a relaxed street cut; size down for closer fit.',
      craftDetails: [
        '1-inch thick mock-ribbed collar resists stretching',
        'Open-end carded yarn for crisp, structured drape',
        'Twin-needle coverstitch hems for daily durability',
      ],
      colorway: 'Bone',
      care: 'Machine wash cold, do not tumble dry',
      silhouette: 'tee',
      visualTone: { base: '#ECEAE2', shade: '#D4D0C4', accent: '#101010' },
      colorVariants: [
        {
          id: 'bone',
          name: 'Bone',
          hex: '#ECEAE2',
          image: '/images/product-tee.png',
          stock: 22,
          sizeStock: { S: 4, M: 7, L: 7, XL: 4 },
        },
        {
          id: 'onyx',
          name: 'Onyx',
          hex: '#191919',
          stock: 14,
          sizeStock: { S: 2, M: 5, L: 4, XL: 3 },
        },
      ],
      stock: 36,
    },
    {
      id: 'utility-cargo',
      sku: '003',
      name: 'UTILITY CARGO',
      price: '$110',
      specs: 'Olive / Relaxed fit',
      image: '/images/product-cargo.png',
      alt: 'Bernos Utility Cargo trousers in olive relaxed fit',
      category: 'BOTTOMS',
      sizes: ['28', '30', '32', '34'],
      description:
        'Engineered from stone-washed cotton ripstop with articulated knee pleats and gusseted side bellows pockets. Designed to stack cleanly over sneakers with concealed hem drawcords.',
      fabric: '100% Cotton Ripstop (310 GSM)',
      fit: 'Wide, relaxed straight leg',
      fitProfile: 'RELAXED',
      modelNote: 'Model wears size 32; adjustable interior waist tabs included.',
      craftDetails: [
        'Tear-resistant crosshatch 310 GSM ripstop weave',
        'Articulated 4-dart knee volume for unrestricted stride',
        'Concealed internal ankle toggles for cinched or wide wear',
      ],
      colorway: 'Olive',
      care: 'Machine wash cold, low tumble or line dry',
      silhouette: 'cargo',
      visualTone: { base: '#555E47', shade: '#3F4734', accent: '#6B755A' },
      colorVariants: [
        {
          id: 'olive',
          name: 'Olive',
          hex: '#555E47',
          image: '/images/product-cargo.png',
          stock: 12,
          sizeStock: { '28': 2, '30': 4, '32': 4, '34': 2 },
        },
        {
          id: 'slate-stone',
          name: 'Slate Stone',
          hex: '#4C525C',
          stock: 6,
          sizeStock: { '28': 1, '30': 2, '32': 2, '34': 1 },
        },
      ],
      stock: 18,
    },
  ] satisfies ProductItem[],
};

export const EXTENDED_CLOTHES: ProductItem[] = [
  {
    id: 'heavyweight-zip-hoodie',
    sku: '004',
    name: 'HEAVYWEIGHT ZIP HOODIE',
    price: '$105',
    specs: 'Charcoal wash / 500 GSM',
    image: '/src/assets/images/product_zip_hoodie_1795791185661.jpg',
    alt: 'Bernos Heavyweight Zip Hoodie in charcoal wash 500 GSM fleece',
    category: 'OUTERWEAR',
    sizes: ['S', 'M', 'L', 'XL'],
    description:
      'Constructed in dense 500 GSM French terry with a two-way matte metal zipper and structured hood that holds its shape. Pre-shrunk and garment-dyed for subtle seam highs and lows.',
    fabric: '100% Organic French Terry (500 GSM)',
    fit: 'Oversized, structured rib hem',
    fitProfile: 'OVERSIZED',
    modelNote: 'Generous chest room for layering over heavyweight tees.',
    craftDetails: [
      'Custom oxidized two-way YKK Excella metal zipper',
      'Heavy 500 GSM dry-loop interior that breathes year-round',
      'Reinforced kangaroo pocket bar-tacks',
    ],
    colorway: 'Charcoal Wash',
    care: 'Machine wash cold gentle cycle, flat dry',
    silhouette: 'zip-hoodie',
    visualTone: { base: '#3A3C40', shade: '#27292C', accent: '#A6ABB4' },
    stock: 15,
  },
  {
    id: 'box-fit-longsleeve',
    sku: '005',
    name: 'BOX FIT LONGSLEEVE',
    price: '$60',
    specs: 'Washed slate / 280 GSM',
    image: '/src/assets/images/product_longsleeve_tee_1795791186037.jpg',
    alt: 'Bernos Box Fit Longsleeve in washed slate 280 GSM heavyweight cotton',
    category: 'TOPS',
    sizes: ['S', 'M', 'L', 'XL'],
    description:
      'Layering staple cut with a thick mock-ribbed neckline and reinforced cuff ribbing. Pigment-dyed slate cotton gives every piece subtle tonal depth and zero-twist structure.',
    fabric: '100% Ring-Spun Jersey (280 GSM)',
    fit: 'Boxy fit, elongated sleeves',
    fitProfile: 'BOXY',
    modelNote: 'Take your regular size for slightly dropped shoulders.',
    craftDetails: [
      'Pigment garment dye creates unique tonal depth per piece',
      'Snug double-knit wrist cuffs stack cleanly',
      'Pre-shrunk cotton with zero side-seam torque',
    ],
    colorway: 'Washed Slate',
    care: 'Machine wash cold with similar colors',
    silhouette: 'longsleeve',
    visualTone: { base: '#4C525C', shade: '#383D45', accent: '#6B727E' },
    stock: 28,
  },
  {
    id: 'field-overshirt',
    sku: '006',
    name: 'FIELD OVERSHIRT',
    price: '$120',
    specs: 'Matte black / Heavy twill',
    image: '/src/assets/images/product_field_overshirt_1795791185857.jpg',
    alt: 'Bernos Field Overshirt jacket in matte black heavy cotton twill',
    category: 'OUTERWEAR',
    sizes: ['S', 'M', 'L', 'XL'],
    description:
      'Built like a lightweight work jacket from brushed bull-twill with twin bellows chest pockets and concealed side welt pockets. Finished with custom matte tonal snap hardware.',
    fabric: '100% Brushed Cotton Bull-Twill (390 GSM)',
    fit: 'Structured boxy overshirt cut',
    fitProfile: 'BOXY',
    modelNote: 'Designed as an outer shell over tees or light knits.',
    craftDetails: [
      '390 GSM densely woven bull-twill blocks wind cleanly',
      'Matte-black powder-coated brass snaps',
      'Hidden side-entry hand pockets plus twin chest bellows',
    ],
    colorway: 'Matte Black',
    care: 'Spot clean or cold wash, hang dry',
    silhouette: 'overshirt',
    visualTone: { base: '#1B1C1E', shade: '#101011', accent: '#36383D' },
    stock: 12,
  },
  {
    id: 'wide-sweatpant',
    sku: '007',
    name: 'WIDE SWEATPANT',
    price: '$90',
    specs: 'Ash heather / 460 GSM',
    image: '/src/assets/images/product_wide_sweatpant_1795791188588.jpg',
    alt: 'Bernos Wide Sweatpant in ash heather 460 GSM heavyweight fleece',
    category: 'BOTTOMS',
    sizes: ['S', 'M', 'L', 'XL'],
    description:
      'Full-volume open-hem sweatpants tailored with front pintuck seams for a clean drape. Features a triple-stitched elastic waistband, heavy cotton drawcord, and deep zip pockets.',
    fabric: '85% Cotton / 15% Poly Heavy Fleece (460 GSM)',
    fit: 'Wide straight leg, open hem',
    fitProfile: 'OVERSIZED',
    modelNote: 'Full straight leg drapes wide over chunky soles.',
    craftDetails: [
      'Front stitched pintuck creases preserve tailored structure',
      '460 GSM low-pill heather fleece with soft brushed backing',
      'Concealed zip side pockets secure keys and phone',
    ],
    colorway: 'Ash Heather',
    care: 'Machine wash cold, lay flat to dry',
    silhouette: 'sweatpant',
    visualTone: { base: '#C7C9CB', shade: '#AAADB0', accent: '#101010' },
    stock: 20,
  },
];

export const ALL_CLOTHES: ProductItem[] = [
  ...DROP_SECTION.products,
  ...EXTENDED_CLOTHES,
];
