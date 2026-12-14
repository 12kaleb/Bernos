import { motion } from 'motion/react';
import { STORY_SECTION } from '../data/collection';

const EASE = [0.16, 1, 0.3, 1] as const;

export function StorySection() {
  return (
    <section
      id="story"
      aria-labelledby="story-heading"
      className="w-full bg-[#101010] px-5 sm:px-8 py-14 sm:py-[72px] scroll-mt-[84px]"
    >
      <div className="max-w-[1320px] mx-auto flex flex-col lg:flex-row items-start gap-6 lg:gap-[80px]">
        <motion.div
          initial={{ opacity: 0, x: -20 }}
          whileInView={{ opacity: 1, x: 0 }}
          viewport={{ once: false, amount: 0.12 }}
          transition={{ duration: 0.65, delay: 0.14, ease: EASE }}
          className="lg:w-[240px] shrink-0"
        >
          <p className="font-body text-[14px] leading-[1.2] tracking-[0.03em] text-[#C1FF00] whitespace-nowrap">
            {STORY_SECTION.kicker}
          </p>
        </motion.div>

        <div className="flex-1 min-w-0">
          <motion.h2
            id="story-heading"
            initial={{ opacity: 0, y: 32 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: false, amount: 0.12 }}
            transition={{ duration: 0.7, delay: 0.3, ease: EASE }}
            className="font-display font-black text-[36px] sm:text-[52px] lg:text-[62px] leading-[1] tracking-[-0.04em] text-[#F1F0EA]"
          >
            {STORY_SECTION.heading}
          </motion.h2>
          <motion.p
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: false, amount: 0.12 }}
            transition={{ duration: 0.75, delay: 0.46, ease: EASE }}
            className="mt-6 sm:mt-[30px] font-body text-[17px] sm:text-[22px] leading-[1.5] tracking-[0.03em] text-[#F1F0EA] max-w-[994px]"
          >
            {STORY_SECTION.body}
          </motion.p>
        </div>
      </div>
    </section>
  );
}
