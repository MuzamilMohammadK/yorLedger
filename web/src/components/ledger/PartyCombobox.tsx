import React, { useEffect, useId, useRef, useState } from 'react';
import { Search, UserPlus } from 'lucide-react';
import { Party, getStateByCode } from '@yorbalance/shared';

export interface PartyComboboxProps {
  parties: Party[];
  selectedParty: Party | null;
  query: string;
  onQueryChange: (q: string) => void;
  onSelect: (party: Party) => void;
  onClear: () => void;
  onNewParty?: () => void;
  label: string;
  placeholder: string;
  noPartyLabel: string;
  addNewPartyLabel: string;
  changeLabel?: string;
  stateLabel: string;
  taxModeLabel?: string;
  partyState?: string;
  error?: string;
  inputClassName: string;
  disabled?: boolean;
}

/**
 * Accessible party combobox supporting mouse, touch, and keyboard navigation
 * (ArrowUp, ArrowDown, Enter, Escape) without blur/click race conditions.
 */
export const PartyCombobox: React.FC<PartyComboboxProps> = ({
  parties,
  selectedParty,
  query,
  onQueryChange,
  onSelect,
  onClear,
  onNewParty,
  label,
  placeholder,
  noPartyLabel,
  addNewPartyLabel,
  changeLabel = 'Change',
  stateLabel,
  taxModeLabel,
  partyState,
  error,
  inputClassName,
  disabled = false,
}) => {
  const uid = useId();
  const inputId = `${uid}-party-input`;
  const listboxId = `${uid}-party-listbox`;
  const inputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [isOpen, setIsOpen] = useState(true);
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  // Keep activeIndex in bounds when filtered list changes
  useEffect(() => {
    if (parties.length === 0) {
      setActiveIndex(-1);
    } else if (activeIndex >= parties.length) {
      setActiveIndex(0);
    }
  }, [parties.length, activeIndex]);

  // Scroll highlighted option into view during keyboard navigation
  useEffect(() => {
    if (activeIndex >= 0 && optionRefs.current[activeIndex]) {
      optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const handleSelect = (p: Party) => {
    setIsOpen(false);
    setActiveIndex(-1);
    onSelect(p);
  };

  const handleChangeClick = () => {
    onClear();
    setIsOpen(true);
    setActiveIndex(0);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(parties.length > 0 ? 0 : -1);
      } else if (parties.length > 0) {
        setActiveIndex(prev => (prev < parties.length - 1 ? prev + 1 : 0));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        setActiveIndex(parties.length > 0 ? parties.length - 1 : -1);
      } else if (parties.length > 0) {
        setActiveIndex(prev => (prev > 0 ? prev - 1 : parties.length - 1));
      }
    } else if (e.key === 'Enter') {
      if (isOpen && parties.length > 0) {
        e.preventDefault();
        const target = activeIndex >= 0 && activeIndex < parties.length ? parties[activeIndex] : parties[0];
        if (target) handleSelect(target);
      }
    } else if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
        setActiveIndex(-1);
      }
    }
  };

  if (selectedParty) {
    return (
      <div data-error-field={error ? 'party_id' : undefined}>
        <label className="block text-sm font-bold text-slate-900 mb-1">{label}</label>
        <div className="w-full min-h-[44px] px-3 py-2 rounded-[10px] border border-indigo-600 bg-indigo-50 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <span className="block text-base font-bold text-slate-900 truncate">{selectedParty.name}</span>
            <span className="block text-xs text-slate-600">
              {selectedParty.owner_name ? `${selectedParty.owner_name} · ` : ''}
              {selectedParty.phone}
              {selectedParty.gstin ? ` · ${selectedParty.gstin}` : ''}
            </span>
            <span className="block text-xs text-slate-600">
              {stateLabel}: {getStateByCode(partyState ?? '')?.name ?? '—'} ({partyState || '—'})
              {taxModeLabel ? ` · ${taxModeLabel}` : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={handleChangeClick}
            disabled={disabled}
            className="shrink-0 min-h-[36px] px-3 py-1.5 rounded-lg border border-indigo-300 bg-white text-xs font-bold text-indigo-700 hover:bg-indigo-100 active:bg-indigo-200 transition-colors"
          >
            {changeLabel}
          </button>
        </div>
      </div>
    );
  }

  const activeOptionId = activeIndex >= 0 && parties[activeIndex] ? `${uid}-opt-${parties[activeIndex].id}` : undefined;

  return (
    <div data-error-field={error ? 'party_id' : undefined}>
      <label htmlFor={inputId} className="block text-sm font-bold text-slate-900 mb-1">{label}</label>
      <div className="relative">
        <Search className="w-4 h-4 absolute left-3 top-3.5 text-slate-400 pointer-events-none" />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          aria-autocomplete="list"
          aria-invalid={!!error}
          disabled={disabled}
          value={query}
          onFocus={() => setIsOpen(true)}
          onChange={e => {
            onQueryChange(e.target.value);
            setIsOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={`${inputClassName} pl-9`}
        />
      </div>

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={label}
          className="mt-2 rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-y-auto"
          style={{ maxHeight: '188px' }}
        >
          {parties.map((p, idx) => {
            const isHighlighted = idx === activeIndex;
            return (
              <button
                key={p.id}
                ref={el => { optionRefs.current[idx] = el; }}
                id={`${uid}-opt-${p.id}`}
                type="button"
                role="option"
                aria-selected={isHighlighted}
                onPointerDown={e => e.preventDefault()}
                onMouseDown={e => e.preventDefault()}
                onClick={() => handleSelect(p)}
                className={`w-full min-h-[44px] px-3 py-2 text-left flex flex-col justify-center transition-colors ${
                  isHighlighted ? 'bg-indigo-50 text-indigo-950' : 'hover:bg-slate-50 active:bg-slate-100'
                }`}
              >
                <span className="block text-sm font-semibold text-slate-900">{p.name}</span>
                <span className="block text-xs text-slate-500">{p.phone}</span>
              </button>
            );
          })}
          {parties.length === 0 && (
            <p className="px-3 py-3 text-sm text-slate-500">{noPartyLabel}</p>
          )}
          {onNewParty && (
            <button
              type="button"
              onPointerDown={e => e.preventDefault()}
              onMouseDown={e => e.preventDefault()}
              onClick={onNewParty}
              className="w-full min-h-[44px] px-3 text-left text-sm font-bold text-indigo-700 hover:bg-indigo-50 flex items-center gap-2"
            >
              <UserPlus className="w-4 h-4 shrink-0" /> {addNewPartyLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
