import { useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { FlyArcKeyframes, FlyTargetScope } from '../utils/flyToBag';

export interface ActiveFlyItem {
  id: number;
  imageSrc: string;
  alt: string;
  badgeText?: string;
  arc: FlyArcKeyframes;
  targetScope: FlyTargetScope;
}

interface FlyToBagLayerProps {
  items: ActiveFlyItem[];
  onFlightComplete: (id: number, targetScope: FlyTargetScope) => void;
}

export function FlyToBagLayer({
  items,
  onFlightComplete,
}: FlyToBagLayerProps) {
  const prefersReducedMotion = useReducedMotion();
  const completedIdsRef = useRef<Set<number>>(new Set());

  if (prefersReducedMotion || items.length === 0) {
    return null;
  }

  const handleComplete = (item: ActiveFlyItem) => {
    if (completedIdsRef.current.has(item.id)) return;
    completedIdsRef.current.add(item.id);
    if (completedIdsRef.current.size > 40) {
      completedIdsRef.current.clear();
    }
    onFlightComplete(item.id, item.targetScope);
  };

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[90] pointer-events-none overflow-hidden"
    >
      {items.map((item) => {
        const { arc } = item;
        return (
          <motion.div
            key={item.id}
            data-testid="flying-cart-item"
            data-fly-target={item.targetScope}
            style={{
              position: 'fixed',
              left: 0,
              top: 0,
              width: arc.startWidth,
              height: arc.startHeight,
              transformOrigin: 'center center',
              willChange: 'transform, opacity',
            }}
            initial={{
              x: arc.x[0],
              y: arc.y[0],
              scale: arc.scale[0],
              rotate: arc.rotate[0],
              opacity: arc.opacity[0],
            }}
            animate={{
              x: arc.x,
              y: arc.y,
              scale: arc.scale,
              rotate: arc.rotate,
              opacity: arc.opacity,
            }}
            transition={{
              duration: arc.durationSec,
              ease: [0.22, 1, 0.36, 1],
              times: arc.times,
              opacity: {
                duration: arc.durationSec,
                times: arc.opacityTimes,
                ease: 'linear',
              },
            }}
            onAnimationComplete={() => handleComplete(item)}
            className="bg-[#D8D7D2] border-2 border-[#101010] ring-1 ring-[#C1FF00] shadow-[0_14px_32px_rgba(16,16,16,0.38)] overflow-hidden"
          >
            <img
              src={item.imageSrc}
              alt={item.alt}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center"
            />
            {item.badgeText && (
              <span className="absolute bottom-0 right-0 bg-[#101010] text-[#C1FF00] px-1.5 py-0.5 font-body text-[9px] font-semibold leading-none tracking-[0.04em] tabular-nums">
                {item.badgeText}
              </span>
            )}
          </motion.div>
        );
      })}
    </div>
  );
}
