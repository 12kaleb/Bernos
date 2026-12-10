import { motion } from 'motion/react';
import { STATEMENT_BANNER_PARTS } from '../data/collection';
import { formatStatementBanner } from '../utils/navigation';

const EASE = [0.16, 1, 0.3, 1] as const;

export function StatementBanner() {
  const bannerText = formatStatementBanner(STATEMENT_BANNER_PARTS);

  return (
    <motion.section
      aria-label="Brand Statement"
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: false, amount: 0.2 }}
      transition={{ duration: 0.65, delay: 0.12, ease: EASE }}
      className="w-full bg-[#C1FF00] px-5 sm:px-8 py-[18px] min-h-[65px] flex items-center justify-center"
    >
      <motion.p
        initial={{ opacity: 0, y: 12 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: false, amount: 0.2 }}
        transition={{ duration: 0.6, delay: 0.26, ease: EASE }}
        className="font-display font-black text-[13px] sm:text-[24px] leading-[1.2] tracking-[0.03em] text-[#101010] text-center sm:whitespace-pre-wrap"
      >
        <span className="hidden sm:inline">{bannerText}</span>
        <span className="sm:hidden">{STATEMENT_BANNER_PARTS.join(' / ')}</span>
      </motion.p>
    </motion.section>
  );
}
