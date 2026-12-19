import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import type { BernosAuthUser } from '../supabase';
import { motion } from 'motion/react';
import {
  ArrowUpRight,
  Heart,
  Menu,
  PackageSearch,
  ShieldCheck,
  ShoppingBag,
  User as UserIcon,
  X,
} from 'lucide-react';
import { NAV_LINKS } from '../data/collection';
import { getUserDisplayHandle } from '../utils/authVerification';
import {
  scrollToSection,
  shouldCloseMenuOnScroll,
  type ActiveSection,
} from '../utils/navigation';
import { getStudioTriggerLabel } from '../utils/rolePermissions';

interface NavbarProps {
  onExploreClothes: () => void;
  onOpenTrackOrder?: () => void;
  onOpenWishlist?: () => void;
  onOpenCart: () => void;
  onOpenAuth: () => void;
  onOpenAdmin: () => void;
  user: BernosAuthUser | null;
  isAdmin?: boolean;
  isAdminManager?: boolean;
  isRootAdmin?: boolean;
  wishlistCount?: number;
  bagCount?: number;
  bagPulseKey?: number;
  activeSection?: ActiveSection;
}

export function Navbar({
  onExploreClothes,
  onOpenTrackOrder,
  onOpenWishlist,
  onOpenCart,
  onOpenAuth,
  onOpenAdmin,
  user,
  isAdmin = false,
  isAdminManager = false,
  isRootAdmin = false,
  wishlistCount = 0,
  bagCount = 0,
  bagPulseKey = 0,
  activeSection = 'top',
}: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isBagReceiving, setIsBagReceiving] = useState(false);
  const navContainerRef = useRef<HTMLDivElement | null>(null);
  const openScrollYRef = useRef(0);

  useEffect(() => {
    if (bagPulseKey <= 0) return;
    setIsBagReceiving(true);
    const timer = window.setTimeout(() => setIsBagReceiving(false), 420);
    return () => window.clearTimeout(timer);
  }, [bagPulseKey]);

  const closeMenuImmediately = useCallback(() => {
    setMobileMenuOpen(false);
  }, []);

  useEffect(() => {
    if (!mobileMenuOpen) return;

    openScrollYRef.current = window.scrollY;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMenuImmediately();
      }
    };

    const handleScroll = () => {
      if (shouldCloseMenuOnScroll(openScrollYRef.current, window.scrollY)) {
        closeMenuImmediately();
      }
    };

    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        navContainerRef.current &&
        !navContainerRef.current.contains(target)
      ) {
        closeMenuImmediately();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, { passive: true });
    document.addEventListener('pointerdown', handleOutsidePointerDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll);
      document.removeEventListener('pointerdown', handleOutsidePointerDown);
    };
  }, [mobileMenuOpen, closeMenuImmediately]);

  const handleNavClick = (
    event: MouseEvent<HTMLAnchorElement>,
    targetId: string
  ) => {
    event.preventDefault();
    closeMenuImmediately();
    scrollToSection(targetId);
  };

  const secondaryLinks = NAV_LINKS.filter((link) => link.label !== 'NEW DROP');
  const firstToken = getUserDisplayHandle(user).split(/\s+/)[0] ?? 'MEMBER';
  const accountLabel = user ? firstToken.slice(0, 12).toUpperCase() : 'SIGN UP';

  return (
    <div
      ref={navContainerRef}
      className="w-full bg-[#101010]/95 backdrop-blur-sm sticky top-0 z-40 border-b border-white/10"
    >
      <nav
        aria-label="Primary"
        className="max-w-[1440px] mx-auto w-full px-4 sm:px-6 lg:px-8 h-16 sm:h-[72px] grid grid-cols-[auto_1fr_auto] items-center gap-4"
      >
        {/* Left Zone: Brand Wordmark */}
        <a
          href="#top"
          onClick={(e) => handleNavClick(e, 'top')}
          className="font-display font-black text-[22px] sm:text-[25px] leading-none tracking-[-0.05em] text-[#F1F0EA] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00]"
        >
          BERNOS®
        </a>

        {/* Center Zone: Clean Storefront Navigation (Desktop / Laptop) */}
        <div className="hidden lg:flex items-center justify-center gap-5 xl:gap-8 min-w-0">
          <a
            href="#drop"
            onClick={(e) => handleNavClick(e, 'drop')}
            className={`font-body text-[11.5px] xl:text-[12.5px] leading-none tracking-[0.06em] py-1.5 border-b transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00] ${
              activeSection === 'drop'
                ? 'text-[#C1FF00] border-[#C1FF00]'
                : 'text-[#F1F0EA]/90 border-transparent hover:text-[#C1FF00] hover:border-[#C1FF00]/60'
            }`}
          >
            NEW DROP
          </a>

          <button
            type="button"
            onClick={onExploreClothes}
            aria-label="Explore clothes archive"
            className="font-body text-[11.5px] xl:text-[12.5px] leading-none tracking-[0.06em] py-1.5 border-b border-transparent text-[#F1F0EA]/90 hover:text-[#C1FF00] hover:border-[#C1FF00]/60 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00]"
          >
            EXPLORE CLOTHES
          </button>

          <a
            href="#fit-builder"
            onClick={(e) => handleNavClick(e, 'fit-builder')}
            className={`font-body text-[11.5px] xl:text-[12.5px] leading-none tracking-[0.06em] py-1.5 border-b transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00] ${
              activeSection === 'fit-builder'
                ? 'text-[#C1FF00] border-[#C1FF00]'
                : 'text-[#F1F0EA]/90 border-transparent hover:text-[#C1FF00] hover:border-[#C1FF00]/60'
            }`}
          >
            STYLED FITS
          </a>

          {secondaryLinks.map((link) => {
            const isActive = activeSection === link.targetId;
            return (
              <a
                key={link.label}
                href={`#${link.targetId}`}
                onClick={(e) => handleNavClick(e, link.targetId)}
                className={`font-body text-[11.5px] xl:text-[12.5px] leading-none tracking-[0.06em] py-1.5 border-b transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00] ${
                  isActive
                    ? 'text-[#C1FF00] border-[#C1FF00]'
                    : 'text-[#F1F0EA]/90 border-transparent hover:text-[#C1FF00] hover:border-[#C1FF00]/60'
                }`}
              >
                {link.label}
              </a>
            );
          })}
        </div>

        {/* Right Zone: Utility, Account, Bag & Mobile Menu Toggle */}
        <div className="col-start-3 h-full flex items-center justify-end gap-2 sm:gap-2.5 shrink-0">
          {onOpenTrackOrder && (
            <button
              type="button"
              onClick={onOpenTrackOrder}
              aria-label="Track an existing order"
              className="hidden lg:inline-flex items-center gap-1.5 h-9 px-2.5 font-body text-[11px] xl:text-[12px] leading-none tracking-[0.05em] text-[#F1F0EA]/80 hover:text-[#C1FF00] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00]"
            >
              <PackageSearch className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>TRACK ORDER</span>
            </button>
          )}

          <span
            aria-hidden="true"
            className="hidden lg:block h-4 w-px bg-white/15 mx-0.5"
          />

          {isAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              aria-label={
                isRootAdmin && isAdminManager
                  ? 'Open root admin studio'
                  : isAdminManager
                    ? 'Open branch admin studio'
                    : 'Open team operations portal'
              }
              className="hidden lg:inline-flex items-center gap-1.5 h-9 px-3 border border-[#C1FF00]/80 bg-[#C1FF00]/10 text-[#C1FF00] hover:bg-[#C1FF00] hover:text-[#101010] font-body text-[11px] font-semibold leading-none tracking-[0.04em] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00]"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {isRootAdmin && isAdminManager
                  ? 'ROOT ADMIN'
                  : isAdminManager
                    ? 'BRANCH ADMIN'
                    : 'TEAM'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAuth}
            aria-label={
              user
                ? `Open member account (${getUserDisplayHandle(user)})`
                : 'Sign up or sign in'
            }
            className={`hidden lg:inline-flex items-center gap-1.5 h-9 px-3 border font-body text-[11px] leading-none tracking-[0.04em] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00] ${
              user
                ? 'border-[#C1FF00]/65 text-[#C1FF00] hover:bg-[#C1FF00] hover:text-[#101010]'
                : 'border-white/25 text-[#F1F0EA] hover:border-[#C1FF00] hover:text-[#C1FF00]'
            }`}
          >
            <UserIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{accountLabel}</span>
          </button>

          {onOpenWishlist && (
            <button
              type="button"
              onClick={onOpenWishlist}
              aria-label={`Open saved wishlist (${wishlistCount} items)`}
              className={`hidden lg:inline-flex items-center justify-center gap-1.5 h-9 px-2.5 border font-body text-[11px] leading-none tracking-[0.04em] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00] ${
                wishlistCount > 0
                  ? 'border-[#C1FF00]/65 text-[#C1FF00] hover:bg-[#C1FF00] hover:text-[#101010]'
                  : 'border-white/25 text-[#F1F0EA] hover:border-[#C1FF00] hover:text-[#C1FF00]'
              }`}
            >
              <Heart
                className={`w-3.5 h-3.5 shrink-0 ${wishlistCount > 0 ? 'fill-current' : ''}`}
                aria-hidden="true"
              />
              <span className="tabular-nums">{wishlistCount}</span>
            </button>
          )}

          <motion.button
            type="button"
            data-bag-target="navbar"
            onClick={onOpenCart}
            aria-label={`Open shopping bag (${bagCount} items)`}
            animate={
              isBagReceiving
                ? {
                    scale: [1, 1.15, 0.96, 1],
                    boxShadow: [
                      '0 0 0 0 rgba(193, 255, 0, 0.85)',
                      '0 0 0 10px rgba(193, 255, 0, 0)',
                    ],
                  }
                : { scale: 1, boxShadow: '0 0 0 0 rgba(193, 255, 0, 0)' }
            }
            transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
            className={`inline-flex items-center justify-center gap-1.5 h-10 lg:h-9 px-3 sm:px-3.5 font-body text-[11px] font-semibold leading-none tracking-[0.04em] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C1FF00] ${
              bagCount > 0
                ? 'bg-[#C1FF00] text-[#101010] hover:bg-[#d2ff47]'
                : 'bg-[#F1F0EA] text-[#101010] hover:bg-[#C1FF00]'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">BAG ({bagCount})</span>
          </motion.button>

          <button
            type="button"
            aria-label={
              mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'
            }
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-navigation-drawer"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className={`lg:hidden inline-flex items-center justify-center w-10 h-10 border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C1FF00] ${
              mobileMenuOpen
                ? 'border-[#C1FF00] bg-[#C1FF00] text-[#101010]'
                : 'border-white/25 text-[#F1F0EA] hover:border-[#C1FF00] hover:text-[#C1FF00]'
            }`}
          >
            {mobileMenuOpen ? (
              <X className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Menu className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </nav>

      {/* Structured Full-Width Mobile / Tablet Tap Overlay Menu Drawer */}
      {mobileMenuOpen && (
        <div
          id="mobile-navigation-drawer"
          className="lg:hidden absolute left-0 right-0 top-full z-40 border-t border-b border-white/15 bg-[#101010] shadow-[0_24px_48px_rgba(0,0,0,0.65)] px-4 sm:px-6 py-5 flex flex-col gap-5 max-h-[calc(100vh-4rem)] overflow-y-auto"
        >
          <div className="flex flex-col divide-y divide-white/10">
            <a
              href="#drop"
              onClick={(e) => handleNavClick(e, 'drop')}
              className={`min-h-[44px] flex items-center justify-between py-2.5 font-body text-[13px] tracking-[0.06em] transition-colors ${
                activeSection === 'drop'
                  ? 'text-[#C1FF00]'
                  : 'text-[#F1F0EA] hover:text-[#C1FF00]'
              }`}
            >
              <span className="flex items-center gap-3">
                <span className="text-[10px] text-white/40 tabular-nums">01</span>
                <span>NEW DROP</span>
              </span>
              <ArrowUpRight className="w-4 h-4 text-white/35" aria-hidden="true" />
            </a>

            <button
              type="button"
              onClick={() => {
                closeMenuImmediately();
                onExploreClothes();
              }}
              className="min-h-[44px] w-full flex items-center justify-between py-2.5 font-body text-[13px] tracking-[0.06em] text-[#F1F0EA] hover:text-[#C1FF00] transition-colors text-left cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <span className="text-[10px] text-white/40 tabular-nums">02</span>
                <span>EXPLORE CLOTHES</span>
              </span>
              <ArrowUpRight className="w-4 h-4 text-white/35" aria-hidden="true" />
            </button>

            <a
              href="#fit-builder"
              onClick={(e) => handleNavClick(e, 'fit-builder')}
              className={`min-h-[44px] flex items-center justify-between py-2.5 font-body text-[13px] tracking-[0.06em] transition-colors ${
                activeSection === 'fit-builder'
                  ? 'text-[#C1FF00]'
                  : 'text-[#F1F0EA] hover:text-[#C1FF00]'
              }`}
            >
              <span className="flex items-center gap-3">
                <span className="text-[10px] text-white/40 tabular-nums">03</span>
                <span>STYLED FITS</span>
              </span>
              <ArrowUpRight className="w-4 h-4 text-white/35" aria-hidden="true" />
            </a>

            {secondaryLinks.map((link, idx) => {
              const isActive = activeSection === link.targetId;
              return (
                <a
                  key={link.label}
                  href={`#${link.targetId}`}
                  onClick={(e) => handleNavClick(e, link.targetId)}
                  className={`min-h-[44px] flex items-center justify-between py-2.5 font-body text-[13px] tracking-[0.06em] transition-colors ${
                    isActive
                      ? 'text-[#C1FF00]'
                      : 'text-[#F1F0EA] hover:text-[#C1FF00]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <span className="text-[10px] text-white/40 tabular-nums">
                      0{idx + 4}
                    </span>
                    <span>{link.label}</span>
                  </span>
                  <ArrowUpRight
                    className="w-4 h-4 text-white/35"
                    aria-hidden="true"
                  />
                </a>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-white/15">
            {onOpenTrackOrder && (
              <button
                type="button"
                onClick={() => {
                  closeMenuImmediately();
                  onOpenTrackOrder();
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 border border-white/25 hover:border-[#C1FF00] text-[#F1F0EA] hover:text-[#C1FF00] px-3 py-2.5 font-body text-[11px] tracking-[0.04em] transition-colors cursor-pointer"
              >
                <PackageSearch className="w-3.5 h-3.5" aria-hidden="true" />
                <span>TRACK ORDER</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                closeMenuImmediately();
                onOpenAuth();
              }}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 border px-3 py-2.5 font-body text-[11px] tracking-[0.04em] transition-colors cursor-pointer ${
                onOpenTrackOrder ? '' : 'col-span-2'
              } ${
                user
                  ? 'border-[#C1FF00]/70 text-[#C1FF00] hover:bg-[#C1FF00] hover:text-[#101010]'
                  : 'border-white/25 text-[#F1F0EA] hover:border-[#C1FF00] hover:text-[#C1FF00]'
              }`}
            >
              <UserIcon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{user ? accountLabel : 'SIGN UP'}</span>
            </button>

            {onOpenWishlist && (
              <button
                type="button"
                onClick={() => {
                  closeMenuImmediately();
                  onOpenWishlist();
                }}
                className={`col-span-2 min-h-[44px] inline-flex items-center justify-center gap-2 border px-3 py-2.5 font-body text-[11px] tracking-[0.04em] transition-colors cursor-pointer ${
                  wishlistCount > 0
                    ? 'border-[#C1FF00]/70 text-[#C1FF00] hover:bg-[#C1FF00] hover:text-[#101010]'
                    : 'border-white/25 text-[#F1F0EA] hover:border-[#C1FF00] hover:text-[#C1FF00]'
                }`}
              >
                <Heart
                  className={`w-3.5 h-3.5 ${wishlistCount > 0 ? 'fill-current' : ''}`}
                  aria-hidden="true"
                />
                <span className="tabular-nums">SAVED ({wishlistCount})</span>
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  closeMenuImmediately();
                  onOpenAdmin();
                }}
                className="col-span-2 min-h-[44px] inline-flex items-center justify-center gap-2 bg-[#C1FF00] hover:bg-[#d2ff47] text-[#101010] px-4 py-2.5 font-body text-[11.5px] font-semibold tracking-[0.04em] transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>
                  {getStudioTriggerLabel(isAdminManager, isAdmin, isRootAdmin)}
                </span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
