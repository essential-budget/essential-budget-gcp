/**
 * Add-item bar with autocomplete (shopping-list + recipes plan, section 7.2).
 *
 * Fast entry: type and press enter to add free text (the server canonicalizes
 * it), or tap a suggestion. Suggestions come ONLY from the holder's own
 * purchase history (frequency-ranked, carrying the aisle + typical unit so the
 * new line prices and groups immediately) - we never volunteer grocery items
 * the user has not bought, since a list is personal and is not always
 * groceries. With no matching history the bar just stays empty and they type
 * freely. Picking a suggestion forwards its `prod` / `unit` / `catHint`; the
 * actual add + optimism happen in the hook (HTTP-authoritative, D15).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IonInput, IonItem, IonLabel, IonList, IonNote } from '@ionic/react';
import { addOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
import type {
  CreateShoppingListItem,
  ShoppingSuggestion,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { shoppingListApiService } from '../services/ShoppingListApiService';

const SUGGEST_DEBOUNCE_MS = 180;

interface AddItemBarProps {
  budgetId: string;
  onAdd: (input: CreateShoppingListItem) => void | Promise<unknown>;
}

const AddItemBar: React.FC<AddItemBarProps> = ({ budgetId, onAdd }) => {
  const [value, setValue] = useState('');
  const [suggestions, setSuggestions] = useState<ShoppingSuggestion[]>([]);
  const [focused, setFocused] = useState(false);

  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Drop a stale suggestion response that resolves after a newer keystroke.
  const queryToken = useRef(0);

  const fetchSuggestions = useCallback(
    (q: string) => {
      const token = ++queryToken.current;
      void shoppingListApiService
        .getSuggestions(budgetId, q)
        .then((result) => {
          if (token === queryToken.current) setSuggestions(result);
        })
        .catch(() => {
          if (token === queryToken.current) setSuggestions([]);
        });
    },
    [budgetId],
  );

  useEffect(() => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    const q = value.trim();
    if (q.length === 0) {
      setSuggestions([]);
      return;
    }
    debounceTimer.current = setTimeout(
      () => fetchSuggestions(q),
      SUGGEST_DEBOUNCE_MS,
    );
    return () => {
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [value, fetchSuggestions]);

  const reset = () => {
    setValue('');
    setSuggestions([]);
    queryToken.current++; // ignore any in-flight response
  };

  const addTyped = (e: React.FormEvent) => {
    e.preventDefault();
    const nm = value.trim();
    if (!nm) return;
    void onAdd({ nm });
    reset();
  };

  const addSuggestion = (s: ShoppingSuggestion) => {
    void onAdd({
      nm: s.nm,
      ...(s.prod && { prod: s.prod }),
      ...(s.unit && { unit: s.unit }),
      ...(s.catHint && { catHint: s.catHint }),
      ...(s.brand && { brand: s.brand }),
    });
    reset();
  };

  const showSuggestions = focused && suggestions.length > 0;

  return (
    <div className="shopping-add-bar">
      {showSuggestions && (
        <IonList className="shopping-add-bar__suggestions" lines="none">
          {suggestions.map((s) => (
            <IonItem
              button
              detail={false}
              key={`${s.prod ?? s.nm}-${s.freq}`}
              // onMouseDown so the tap registers before the input blur closes the list.
              onMouseDown={(e) => {
                e.preventDefault();
                addSuggestion(s);
              }}
            >
              <IonLabel>
                <span className="shopping-add-bar__suggestion-name">
                  {s.nm}
                </span>
                {s.catHint && (
                  <IonNote className="shopping-add-bar__suggestion-aisle">
                    {s.catHint}
                  </IonNote>
                )}
              </IonLabel>
            </IonItem>
          ))}
        </IonList>
      )}
      <form className="shopping-add-bar__form" onSubmit={addTyped}>
        <IonInput
          className="shopping-add-bar__input"
          value={value}
          placeholder="Add an item"
          enterkeyhint="done"
          aria-label="Add an item"
          onIonInput={(e) => setValue(e.detail.value ?? '')}
          onIonFocus={() => setFocused(true)}
          // Delay so a suggestion tap (onMouseDown) wins over blur-close.
          onIonBlur={() => setTimeout(() => setFocused(false), 120)}
        />
        {/* Default button type inside the form is "submit", so this (and Enter
            in the field) fires the form's onSubmit. Shared IconButton keeps the
            add affordance consistent with the app's other icon actions. */}
        <IconButton
          ionIcon={addOutline}
          ariaLabel="Add item"
          disabled={value.trim().length === 0}
        />
      </form>
    </div>
  );
};

export default AddItemBar;
