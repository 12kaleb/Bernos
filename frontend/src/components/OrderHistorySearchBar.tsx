import { Search, X } from 'lucide-react';

interface OrderHistorySearchBarProps {
  inputIdPrefix: string;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  dateFilter: string;
  onDateFilterChange: (value: string) => void;
  totalCount: number;
  filteredCount: number;
}

export function OrderHistorySearchBar({
  inputIdPrefix,
  searchQuery,
  onSearchQueryChange,
  dateFilter,
  onDateFilterChange,
  totalCount,
  filteredCount,
}: OrderHistorySearchBarProps) {
  const hasActiveFilter = Boolean(searchQuery.trim() || dateFilter.trim());
  const textInputId = `${inputIdPrefix}-order-search-query`;
  const dateInputId = `${inputIdPrefix}-order-search-date`;

  return (
    <div className="bg-[#E8E7E0] border border-[#101010]/20 p-3 flex flex-col gap-2">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <label htmlFor={textInputId} className="sr-only">
            Search order history by product name or order date
          </label>
          <Search
            className="w-3.5 h-3.5 text-[#101010]/60 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id={textInputId}
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="Product name or date..."
            className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] pl-8 pr-8 py-2 font-body text-[12px] text-[#101010] placeholder:text-[#101010]/45 outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchQueryChange('')}
              aria-label="Clear product or date search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#101010]/60 hover:text-[#101010] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="sm:w-[165px] shrink-0">
          <label htmlFor={dateInputId} className="sr-only">
            Filter order history by exact order date
          </label>
          <input
            id={dateInputId}
            type="date"
            value={dateFilter}
            onChange={(e) => onDateFilterChange(e.target.value)}
            aria-label="Filter by exact order date"
            className="w-full bg-white border border-[#101010]/30 focus:border-[#101010] px-3 py-2 font-body text-[12px] text-[#101010] outline-none tabular-nums"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 font-body text-[10.5px] tracking-[0.03em] text-[#101010]/70 tabular-nums">
        <span>
          {hasActiveFilter
            ? `SHOWING ${filteredCount} OF ${totalCount} ${totalCount === 1 ? 'ORDER' : 'ORDERS'}`
            : `${totalCount} ${totalCount === 1 ? 'ORDER' : 'ORDERS'} · FILTER BY PRODUCT NAME OR ORDER DATE`}
        </span>
        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => {
              onSearchQueryChange('');
              onDateFilterChange('');
            }}
            className="underline underline-offset-2 text-[#101010] hover:text-[#101010]/70 cursor-pointer"
          >
            CLEAR FILTERS
          </button>
        )}
      </div>
    </div>
  );
}
