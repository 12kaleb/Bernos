import { useState } from 'react';
import { motion } from 'motion/react';
import { ArrowUpRight } from 'lucide-react';
import {
  ALL_CLOTHES,
  LOOKBOOK_SECTION,
  type LookbookEntry,
  type ProductItem,
} from '../data/collection';
import {
  formatUsdPriceString,
  type DisplayCurrency,
} from '../utils/catalog';
import { ResponsiveImage } from './ResponsiveImage';

const EASE = [0.16, 1, 0.3, 1] as const;

interface LookbookSectionProps {
  products?: ProductItem[];
  looks?: LookbookEntry[];
  onSelectProduct: (product: ProductItem) => void;
  onExploreClothes: () => void;
  displayCurrency?: DisplayCurrency;
  usdToEtbRate?: number;
}

function LookbookCard({
  look,
  index,
  products,
  onSelectProduct,
  displayCurrency = 'USD',
  usdToEtbRate = 128,
}: {
  look: LookbookEntry;
  index: number;
  products: ProductItem[];
  onSelectProduct: (product: ProductItem) => void;
  displayCurrency?: DisplayCurrency;
  usdToEtbRate?: number;
}) {
  const [imageError, setImageError] = useState(false);

  const featuredProducts = look.featuredProductIds
    .map((id) => products.find((item) => item.id === id))
    .filter((item): item is ProductItem => Boolean(item));

  return (
    <motion.article
      initial={{ opacity: 0, y: 42 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: false, amount: 0.15 }}
      transition={{ duration: 0.7, delay: index * 0.12, ease: EASE }}
      className="flex flex-col"
    >
      <div className="w-full aspect-[4/3] bg-[#D8D7D2] overflow-hidden">
        {!imageError ? (
          <motion.div
            initial={{ scale: 1.05 }}
            whileInView={{ scale: 1 }}
            viewport={{ once: false, amount: 0.15 }}
            transition={{ duration: 0.85, ease: EASE }}
            className="w-full h-full"
          >
            <ResponsiveImage
              src={look.image}
              alt={look.alt}
              sizes="(max-width: 767px) 94vw, 48vw"
              onError={() => setImageError(true)}
              className="w-full h-full object-cover object-center"
            />
          </motion.div>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-[#CECDC6] p-6 text-center">
            <span className="font-display font-black text-[22px] tracking-[-0.03em] text-[#101010]">
              {look.title}
            </span>
          </div>
        )}
      </div>

      <div className="mt-4 flex items-baseline justify-between gap-4">
        <h3 className="font-display font-black text-[20px] sm:text-[24px] leading-[1.05] tracking-[-0.03em] text-[#101010]">
          {look.number} — {look.title}
        </h3>
        <span className="font-body text-[11px] sm:text-[12px] tracking-[0.03em] text-[#101010]/70 whitespace-nowrap shrink-0">
          {look.location}
        </span>
      </div>

      <p className="mt-2 font-body text-[13px] sm:text-[14px] leading-[1.4] tracking-[0.02em] text-[#101010]/80">
        {look.caption}
      </p>

      <div className="mt-4 pt-3 border-t border-[#101010]/15 flex flex-col gap-2">
        <span className="font-body text-[11px] tracking-[0.04em] text-[#101010]/65">
          WORN IN THIS FRAME
        </span>
        <div className="flex flex-wrap gap-2">
          {featuredProducts.map((product) => (
            <button
              key={product.id}
              type="button"
              onClick={() => onSelectProduct(product)}
              className="inline-flex items-center gap-1.5 border border-[#101010]/25 bg-transparent hover:bg-[#101010] hover:border-[#101010] hover:text-[#C1FF00] text-[#101010] px-3 py-2 font-body text-[12px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#101010]"
            >
              <span>{product.name}</span>
              <span className="opacity-70 tabular-nums">
                {formatUsdPriceString(product.price, displayCurrency, usdToEtbRate)}
              </span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
    </motion.article>
  );
}

export function LookbookSection({
  products = ALL_CLOTHES,
  looks = LOOKBOOK_SECTION.looks,
  onSelectProduct,
  onExploreClothes,
  displayCurrency = 'USD',
  usdToEtbRate = 128,
}: LookbookSectionProps) {
  return (
    <section
      id="lookbook"
      aria-labelledby="lookbook-heading"
      className="w-full bg-[#F1F0EA] border-t border-[#101010]/15 px-5 sm:px-8 py-14 sm:py-20 scroll-mt-[84px]"
    >
      <div className="max-w-[1320px] mx-auto flex flex-col gap-8 sm:gap-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="font-body text-[12px] tracking-[0.04em] text-[#101010]/70">
              {LOOKBOOK_SECTION.subheading}
            </p>
            <h2
              id="lookbook-heading"
              className="mt-2 font-display font-black text-[32px] sm:text-[48px] leading-[1] tracking-[-0.04em] text-[#101010]"
            >
              {LOOKBOOK_SECTION.heading}
            </h2>
          </div>

          <button
            type="button"
            onClick={onExploreClothes}
            className="self-start sm:self-auto inline-flex items-center gap-2 bg-[#101010] hover:bg-[#262626] text-[#C1FF00] px-5 py-3 font-body text-[12px] sm:text-[13px] tracking-[0.03em] transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#101010]"
          >
            <span>EXPLORE FULL ARCHIVE ({products.length})</span>
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-6 lg:gap-8">
          {looks.map((look, index) => (
            <LookbookCard
              key={look.id}
              look={look}
              index={index}
              products={products}
              onSelectProduct={onSelectProduct}
              displayCurrency={displayCurrency}
              usdToEtbRate={usdToEtbRate}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
