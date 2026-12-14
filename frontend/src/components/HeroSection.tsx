import { useState, type MouseEvent } from 'react';
import { motion } from 'motion/react';
import { HERO_CONTENT } from '../data/collection';
import { scrollToSection } from '../utils/navigation';
import { ResponsiveImage } from './ResponsiveImage';

const EASE = [0.16, 1, 0.3, 1] as const;

export function HeroSection() {
  const [imageError, setImageError] = useState(false);

  const handleCtaClick = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    scrollToSection(HERO_CONTENT.ctaTargetId);
  };

  return (
    <section
      aria-label="Collection 001 Hero"
      className="relative w-full h-[540px] sm:h-[620px] bg-[#101010] overflow-hidden flex flex-col justify-end px-5 sm:px-8 py-8 sm:py-10"
    >
      {!imageError ? (
        <motion.div
          initial={{ scale: 1.04, opacity: 0.85 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.9, ease: EASE }}
          className="absolute inset-0 w-full h-full pointer-events-none select-none"
        >
          <ResponsiveImage
            src={HERO_CONTENT.image}
            alt={HERO_CONTENT.imageAlt}
            eager
            sizes="100vw"
            onError={() => setImageError(true)}
            className="w-full h-full object-cover object-center"
          />
        </motion.div>
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-br from-[#1f1f1f] via-[#141414] to-[#0a0a0a]"
        />
      )}

      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/25 to-transparent sm:bg-none pointer-events-none"
      />

      <div className="relative z-10 flex flex-col items-start">
        <motion.p
          initial={{ opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: false, amount: 0.1 }}
          transition={{ duration: 0.6, delay: 0.14, ease: EASE }}
          className="font-body text-[13px] sm:text-[14px] leading-[1.2] tracking-[0.03em] text-[#C1FF00]"
        >
          {HERO_CONTENT.eyebrow}
        </motion.p>

        <motion.h1
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: false, amount: 0.1 }}
          transition={{ duration: 0.7, delay: 0.28, ease: EASE }}
          className="mt-[22px] font-display font-black text-[48px] sm:text-[72px] lg:text-[88px] leading-[0.95] tracking-[-0.04em] text-white max-w-[545px]"
        >
          {HERO_CONTENT.headline}
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: false, amount: 0.1 }}
          transition={{ duration: 0.65, delay: 0.42, ease: EASE }}
          className="mt-[22px] font-body text-[16px] sm:text-[18px] leading-[1.2] tracking-[0.03em] text-white max-w-[374px]"
        >
          {HERO_CONTENT.description}
        </motion.p>

        <motion.a
          href={`#${HERO_CONTENT.ctaTargetId}`}
          onClick={handleCtaClick}
          initial={{ opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: false, amount: 0.1 }}
          transition={{ duration: 0.6, delay: 0.56, ease: EASE }}
          className="mt-6 inline-flex items-center justify-center bg-[#C1FF00] hover:bg-[#d2ff47] active:bg-[#b2eb00] text-[#101010] px-6 py-4 font-body text-[14px] leading-[1.2] tracking-[0.03em] transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
        >
          {HERO_CONTENT.ctaLabel}
        </motion.a>
      </div>
    </section>
  );
}
