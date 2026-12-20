import {
  ALL_CLOTHES,
  DROP_SECTION,
  EXTENDED_CLOTHES,
  type ClothingCategory,
  type FitProfile,
  type FitSlotCategory,
  type GarmentSilhouette,
  type GarmentVisualTone,
  type ModelGender,
  type ProductColorVariant,
  type ProductItem,
} from '../../../shared/catalog';

export {
  ALL_CLOTHES,
  DROP_SECTION,
  EXTENDED_CLOTHES,
  type ClothingCategory,
  type FitProfile,
  type FitSlotCategory,
  type GarmentSilhouette,
  type GarmentVisualTone,
  type ModelGender,
  type ProductColorVariant,
  type ProductItem,
};

export interface LookbookEntry {
  id: string;
  number: string;
  title: string;
  location: string;
  image: string;
  alt: string;
  caption: string;
  featuredProductIds: string[];
}

export interface FitModelProfile {
  gender: ModelGender;
  label: string;
  height: string;
  chest: string;
  waist: string;
  fitSummary: string;
}

export interface FitPreset {
  id: string;
  code: string;
  name: string;
  subtitle: string;
  occasion: string;
  stylistNote: string;
  image?: string;
  slots: Partial<Record<FitSlotCategory, string>>;
  recommendedSizes: Partial<Record<FitSlotCategory, string>>;
}

export type FitPhotoLookKey = 'concrete-uniform' | 'night-transit' | 'studio-duo';

export interface StudioModelPhotoAsset {
  src: string;
  alt: string;
  sideSrc: string;
  sideAlt: string;
  layersSrc: string;
  layersAlt: string;
}

export const STUDIO_MODEL_PHOTOS: Record<
  ModelGender,
  Record<FitPhotoLookKey, StudioModelPhotoAsset>
> = {
  MEN: {
    'concrete-uniform': {
      src: '/src/assets/images/model_men_concrete_1795860580222.jpg',
      alt: 'Male studio fit model wearing Bernos Signature Hoodie in washed black over Bone Everyday Tee and Olive Utility Cargo trousers',
      sideSrc: '/src/assets/images/model_men_side_concrete_1797416733529.jpg',
      sideAlt:
        'Male studio fit model side profile wearing Bernos Signature Hoodie in washed black over Bone Everyday Tee and Olive Utility Cargo trousers',
      layersSrc: '/src/assets/images/model_men_layers_studio_1797416738524.jpg',
      layersAlt:
        'Male studio fit model three-quarter layered close-up showing open outerwear collar over Bone Everyday Tee and relaxed trouser waist',
    },
    'night-transit': {
      src: '/src/assets/images/model_men_night_transit_1795860579093.jpg',
      alt: 'Male studio fit model wearing Bernos Matte Black Field Overshirt over Bone Everyday Tee and Ash Heather Wide Sweatpants',
      sideSrc: '/src/assets/images/model_men_side_transit_1797416734774.jpg',
      sideAlt:
        'Male studio fit model side profile wearing Bernos Matte Black Field Overshirt over Bone Everyday Tee and Ash Heather Wide Sweatpants',
      layersSrc: '/src/assets/images/model_men_layers_studio_1797416738524.jpg',
      layersAlt:
        'Male studio fit model three-quarter layered close-up wearing open Matte Black Field Overshirt over Bone Everyday Tee and Ash Heather Wide Sweatpants',
    },
    'studio-duo': {
      src: '/src/assets/images/model_men_studio_duo_1795860578016.jpg',
      alt: 'Male studio fit model wearing Bernos Charcoal Heavyweight Zip Hoodie and Ash Heather Wide Sweatpants',
      sideSrc: '/src/assets/images/model_men_side_transit_1797416734774.jpg',
      sideAlt:
        'Male studio fit model side profile highlighting boxy outerwear drape and wide-leg Ash Heather Sweatpants hem break over black sneakers',
      layersSrc: '/src/assets/images/model_men_layers_studio_1797416738524.jpg',
      layersAlt:
        'Male studio fit model three-quarter layered close-up showing open outerwear over Bone Everyday Tee and Ash Heather Wide Sweatpants',
    },
  },
  WOMEN: {
    'concrete-uniform': {
      src: '/src/assets/images/model_women_concrete_1795860578773.jpg',
      alt: 'Female studio fit model wearing Bernos Signature Hoodie in washed black over Bone Everyday Tee and Olive Utility Cargo trousers',
      sideSrc: '/src/assets/images/model_women_side_concrete_1797416734554.jpg',
      sideAlt:
        'Female studio fit model side profile wearing Bernos Signature Hoodie in washed black over Bone Everyday Tee and Olive Utility Cargo trousers',
      layersSrc: '/src/assets/images/model_women_layers_studio_1797416737505.jpg',
      layersAlt:
        'Female studio fit model three-quarter layered close-up showing open fleece outerwear over Bone Everyday Tee and relaxed drawstring waist',
    },
    'night-transit': {
      src: '/src/assets/images/model_women_night_transit_1795860580644.jpg',
      alt: 'Female studio fit model wearing Bernos Matte Black Field Overshirt over Bone Everyday Tee and Ash Heather Wide Sweatpants',
      sideSrc: '/src/assets/images/model_women_side_transit_1797416736668.jpg',
      sideAlt:
        'Female studio fit model side profile wearing Bernos Matte Black Field Overshirt over Bone Everyday Tee and Ash Heather Wide Sweatpants',
      layersSrc: '/src/assets/images/model_women_layers_studio_1797416737505.jpg',
      layersAlt:
        'Female studio fit model three-quarter layered close-up highlighting outerwear collar, Bone Everyday Tee hem, and Ash Heather Wide Sweatpants',
    },
    'studio-duo': {
      src: '/src/assets/images/model_women_studio_duo_1795860579281.jpg',
      alt: 'Female studio fit model wearing Bernos Charcoal Heavyweight Zip Hoodie and Ash Heather Wide Sweatpants',
      sideSrc: '/src/assets/images/model_women_side_transit_1797416736668.jpg',
      sideAlt:
        'Female studio fit model side profile showing relaxed upper garment drop and wide-leg Ash Heather Sweatpants pooling over sneakers',
      layersSrc: '/src/assets/images/model_women_layers_studio_1797416737505.jpg',
      layersAlt:
        'Female studio fit model three-quarter layered close-up wearing unzipped Charcoal Heavyweight Zip Hoodie over Bone Everyday Tee and Ash Heather Wide Sweatpants',
    },
  },
};

export interface NavLinkItem {
  label: string;
  targetId: string;
}

export const ANNOUNCEMENT_TEXT =
  'DROP 001 IS LIVE  /  BUILT DIFFERENT. WORN YOUR WAY.';

export const NAV_LINKS: NavLinkItem[] = [
  { label: 'NEW DROP', targetId: 'drop' },
  { label: 'LOOKBOOK', targetId: 'lookbook' },
  { label: 'THE BRAND', targetId: 'story' },
];

export const HERO_CONTENT = {
  eyebrow: 'COLLECTION 001 / NO PERMISSION NEEDED',
  headline: 'NOT MADE TO FIT IN.',
  description:
    'For the ones who move different. Heavyweight essentials. Uncompromising attitude.',
  ctaLabel: 'EXPLORE DROP 001',
  ctaTargetId: 'drop',
  image: '/images/hero.png',
  imageAlt:
    'Two models in washed black heavyweight hoodie and olive utility jacket standing against a concrete wall at dusk',
};

export const STATEMENT_BANNER_PARTS = [
  'OWN YOUR SPACE.',
  'MAKE YOUR NOISE.',
  'BERNOS WORLDWIDE.',
];


export const CLOTHING_CATEGORIES: ClothingCategory[] = [
  'ALL',
  'OUTERWEAR',
  'TOPS',
  'BOTTOMS',
];

export const FIT_SLOT_CATEGORIES: FitSlotCategory[] = [
  'OUTERWEAR',
  'TOPS',
  'BOTTOMS',
];

export const FIT_MODEL_PROFILES: Record<ModelGender, FitModelProfile> = {
  MEN: {
    gender: 'MEN',
    label: 'MEN MODEL',
    height: '6\'1" (185 cm)',
    chest: '39" CHEST',
    waist: '31" WAIST',
    fitSummary: 'Broad shoulder structure · relaxed straight leg drape',
  },
  WOMEN: {
    gender: 'WOMEN',
    label: 'WOMEN MODEL',
    height: '5\'8" (173 cm)',
    chest: '33" CHEST',
    waist: '26" WAIST',
    fitSummary: 'Dropped boxy shoulder · high-rise volume silhouette',
  },
};

export const FIT_PRESETS: FitPreset[] = [
  {
    id: 'concrete-uniform',
    code: '01',
    name: 'CONCRETE UNIFORM',
    subtitle: '3 PIECES · 15% OFF',
    occasion: 'EVERYDAY STREET',
    stylistNote:
      'Bernos signature uniform: enzyme-washed 480 GSM fleece cropped slightly over a Bone tee to break up dark ripstop cargo volume.',
    slots: {
      OUTERWEAR: 'signature-hoodie',
      TOPS: 'everyday-tee',
      BOTTOMS: 'utility-cargo',
    },
    recommendedSizes: {
      OUTERWEAR: 'L',
      TOPS: 'M',
      BOTTOMS: '32',
    },
  },
  {
    id: 'night-transit',
    code: '02',
    name: 'NIGHT TRANSIT',
    subtitle: '3 PIECES · 15% OFF',
    occasion: 'CLEAN LAYERED',
    stylistNote:
      'Tailored work-jacket structure paired with wide ash sweatpants — balances boxy upper hardware against a fluid wide-leg drape.',
    slots: {
      OUTERWEAR: 'field-overshirt',
      TOPS: 'everyday-tee',
      BOTTOMS: 'wide-sweatpant',
    },
    recommendedSizes: {
      OUTERWEAR: 'M',
      TOPS: 'M',
      BOTTOMS: 'M',
    },
  },
  {
    id: 'studio-duo',
    code: '03',
    name: 'STUDIO DUO',
    subtitle: '2 PIECES · 10% OFF',
    occasion: 'OFF-DUTY HEAVYWEIGHT',
    stylistNote:
      'Two-piece monochrome lounge uniform built from 500 GSM French terry zip fleece and open-hem 460 GSM pintuck sweatpants.',
    slots: {
      OUTERWEAR: 'heavyweight-zip-hoodie',
      BOTTOMS: 'wide-sweatpant',
    },
    recommendedSizes: {
      OUTERWEAR: 'M',
      BOTTOMS: 'M',
    },
  },
];

export const BEST_SELLERS_SECTION = {
  heading: 'BEST SELLING',
  subheading: '01—05 / MOST WORN PIECES',
  products: [
    ALL_CLOTHES[0],
    ALL_CLOTHES[3],
    ALL_CLOTHES[5],
    ALL_CLOTHES[2],
    ALL_CLOTHES[6],
  ].filter((item): item is ProductItem => Boolean(item)),
};

export const LOOKBOOK_SECTION = {
  heading: 'WORN IN THE WILD',
  subheading: 'LOOKBOOK 001 / SHOP THE FIT',
  looks: [
    {
      id: 'look-concrete-01',
      number: 'LOOK 01',
      title: 'CONCRETE UNIFORM',
      location: 'EAST CONCRETE DECK / DUSK',
      image: '/src/assets/images/lookbook_one_1795857741108.jpg',
      alt: 'Model standing against brutalist concrete pillar in washed black Bernos Signature Hoodie and olive Utility Cargo trousers',
      caption:
        '480 GSM washed black fleece layered directly over crosshatch olive ripstop cargo trousers.',
      featuredProductIds: ['signature-hoodie', 'utility-cargo'],
    },
    {
      id: 'look-overpass-02',
      number: 'LOOK 02',
      title: 'NIGHT TRANSIT',
      location: 'CITY OVERPASS / 19:40',
      image: '/src/assets/images/lookbook_two_1795857740946.jpg',
      alt: 'Two models crossing concrete overpass at twilight wearing matte black Field Overshirt over Bone Tee and charcoal Heavyweight Zip Hoodie with Wide Sweatpants',
      caption:
        'Structured bull-twill outerwear paired with heavyweight dry-hand jersey and wide-leg ash fleece.',
      featuredProductIds: [
        'field-overshirt',
        'everyday-tee',
        'heavyweight-zip-hoodie',
        'wide-sweatpant',
      ],
    },
  ] satisfies LookbookEntry[],
};

export const STORY_SECTION = {
  kicker: 'THIS IS BERNOS. /',
  heading: 'LESS RULES. MORE YOU.',
  body: 'Bernos is a uniform for individuality. Rooted in street culture, made for everyday movement. We believe what you wear should say something, without asking for permission.',
};

export const FOOTER_CONTENT = {
  tagline: 'INDEPENDENT SPIRIT. EVERYDAY UNIFORM.',
  copyright: '© 2026 BERNOS',
  wordmark: 'BERNOS',
  waitlistKicker: 'EXCLUSIVE DROP / TOP CUSTOMERS ONLY',
  waitlistHeading: 'WAITLIST RESERVED FOR VERIFIED TOP BUYERS.',
  shippingPolicy:
    'Studio pickup is free. Delivery fee is $5 starting fee + $0.50 per km, paid directly by the customer to the delivery driver on arrival (not billed by Bernos). 14-day unworn returns with original tags.',
};
