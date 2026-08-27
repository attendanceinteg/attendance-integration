"use client";

import { useRef, useState, useEffect, useCallback, useMemo, KeyboardEvent, ChangeEvent, FocusEvent } from "react";

interface Option {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

interface ComboboxProps {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  error?: string;
  disabled?: boolean;
  searchable?: boolean;
  clearable?: boolean;
  loading?: boolean;
  onSearch?: (query: string) => void;
  hasMore?: boolean;
  onLoadMore?: () => void;
  className?: string;
  name?: string;
  required?: boolean;
}

const inputClass = "w-full rounded-md border border-black/[.12] bg-white px-3 py-2 text-sm text-black placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-400 dark:border-white/[.16] dark:bg-zinc-900 dark:text-zinc-50 dark:placeholder:text-zinc-500";

export function Combobox({
  options,
  value,
  onChange,
  placeholder = "Select...",
  label,
  error,
  disabled = false,
  searchable = true,
  clearable = true,
  loading = false,
  onSearch,
  hasMore = false,
  onLoadMore,
  className = "",
  name,
  required = false,
}: ComboboxProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);

  const filteredOptions = useMemo(() => {
    if (!searchable) return options;
    if (!searchQuery) return options;
    const query = searchQuery.toLowerCase();
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(query) ||
        opt.value.toLowerCase().includes(query) ||
        opt.description?.toLowerCase().includes(query)
    );
  }, [options, searchable, searchQuery]);

  const selectedOption = options.find((opt) => opt.value === value);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      if (!isOpen) {
        if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setIsOpen(true);
          setHighlightedIndex(0);
        }
        return;
      }

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          setHighlightedIndex((prev) => Math.min(prev + 1, filteredOptions.length - 1));
          break;
        case "ArrowUp":
          e.preventDefault();
          setHighlightedIndex((prev) => Math.max(prev - 1, 0));
          break;
        case "Enter":
          e.preventDefault();
          if (highlightedIndex >= 0 && filteredOptions[highlightedIndex]) {
            onChange(filteredOptions[highlightedIndex].value);
            setIsOpen(false);
            setSearchQuery("");
            setHighlightedIndex(-1);
          }
          break;
        case "Escape":
          e.preventDefault();
          setIsOpen(false);
          setSearchQuery("");
          setHighlightedIndex(-1);
          inputRef.current?.blur();
          break;
        case "Tab":
          setIsOpen(false);
          setSearchQuery("");
          setHighlightedIndex(-1);
          break;
      }
    },
    [isOpen, filteredOptions, highlightedIndex, onChange]
  );

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const query = e.target.value;
    setSearchQuery(query);
    setHighlightedIndex(-1);
    onSearch?.(query);
  };

  const handleOptionClick = (option: Option) => {
    onChange(option.value);
    setIsOpen(false);
    setSearchQuery("");
    setHighlightedIndex(-1);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange("");
    setSearchQuery("");
  };

  const handleBlur = (e: FocusEvent<HTMLInputElement>) => {
    setTimeout(() => {
      setIsOpen(false);
      setSearchQuery("");
      setHighlightedIndex(-1);
    }, 200);
  };

  const handleScroll = () => {
    if (optionsRef.current && hasMore && !loading) {
      const { scrollTop, scrollHeight, clientHeight } = optionsRef.current;
      if (scrollTop + clientHeight >= scrollHeight - 50) {
        onLoadMore?.();
      }
    }
  };

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (listRef.current && !listRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setSearchQuery("");
        setHighlightedIndex(-1);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen && highlightedIndex >= 0) {
      const optionEl = optionsRef.current?.querySelector(`[data-index="${highlightedIndex}"]`);
      optionEl?.scrollIntoView({ block: "nearest" });
    }
  }, [highlightedIndex, isOpen]);

  return (
    <div className={`${className} relative`}>
      {label && <label className="block text-xs text-zinc-500 dark:text-zinc-400 mb-1">{label}</label>}
      <div className="relative">
        <input
          ref={inputRef}
          type="text"
          name={name}
          required={required}
          value={searchable ? searchQuery : (selectedOption?.label || "")}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onFocus={() => searchable && setIsOpen(true)}
          onBlur={handleBlur}
          onClick={() => searchable && setIsOpen(true)}
          placeholder={searchable ? placeholder : undefined}
          className={`${inputClass} ${error ? "border-red-400 focus:ring-red-400" : ""} pr-10 ${!searchable ? "cursor-pointer" : ""}`}
          disabled={disabled || loading}
          readOnly={!searchable}
          aria-autocomplete={searchable ? "list" : "none"}
          aria-controls={isOpen ? "combobox-options" : undefined}
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          role="combobox"
        />
        <div className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
          {loading && <svg className="animate-spin w-5 h-5 text-zinc-400" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"/></svg>}
          {!loading && (
            <svg className="w-5 h-5 text-zinc-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          )}
        </div>
        {clearable && value && !disabled && !loading && (
          <button
            type="button"
            onClick={handleClear}
            className="absolute inset-y-0 right-8 flex items-center pr-2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300"
            aria-label="Clear selection"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {error && <p className="mt-1 text-sm text-red-600 dark:text-red-400">{error}</p>}

      {isOpen && (
        <div
          ref={listRef}
          id="combobox-options"
          className="absolute z-50 mt-1 w-full max-h-60 overflow-auto rounded-md border border-black/[.12] bg-white shadow-lg dark:border-white/[.16] dark:bg-zinc-900"
          role="listbox"
        >
          <div
            ref={optionsRef}
            onScroll={handleScroll}
            className="py-1"
          >
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-2 text-sm text-zinc-500 dark:text-zinc-400">
                {searchQuery ? "No matching options" : "No options available"}
              </div>
            ) : (
              filteredOptions.map((option, index) => (
                <button
                  key={option.value}
                  type="button"
                  data-index={index}
                  onClick={() => handleOptionClick(option)}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  className={`w-full px-3 py-2 text-left text-sm ${
                    index === highlightedIndex
                      ? "bg-black/[.05] dark:bg-white/[.08]"
                      : "hover:bg-black/[.03] dark:hover:bg-white/[.05]"
                  } ${option.disabled ? "opacity-50 cursor-not-allowed" : ""}`}
                  role="option"
                  aria-selected={index === highlightedIndex}
                  disabled={option.disabled}
                >
                  <div className="font-medium text-black dark:text-zinc-50">{option.label}</div>
                  {option.description && (
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">{option.description}</div>
                  )}
                </button>
              ))
            )}
            {hasMore && (
              <div className="px-3 py-2 text-xs text-center text-zinc-500 dark:text-zinc-400">
                {loading ? "Loading more..." : "Scroll for more"}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}