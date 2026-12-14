import { ANNOUNCEMENT_TEXT } from '../data/collection';

export function AnnouncementBar() {
  return (
    <div className="w-full bg-[#C1FF00] px-4 py-[9px] min-h-[35px] flex items-center justify-center">
      <p className="font-body text-[12px] sm:text-[14px] leading-[1.2] tracking-[0.03em] text-[#101010] text-center whitespace-pre-wrap">
        {ANNOUNCEMENT_TEXT}
      </p>
    </div>
  );
}
