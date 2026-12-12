'use client';

import {
  createContext,
  useContext,
  useReducer,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from 'react';
import { CartContextValue, CartConfig, CartState, CartItemComposition, ComposedCourseBundleCartItem } from './types';
import { cartReducer, initialCartState } from './cart-reducer';
import { migrateCartStorage, readRequirementState } from './migrate-storage';

// Internal context — exported so useCartProducts can read apiBaseUrl
export const CartConfigContext = createContext<CartConfig>({
  apiBaseUrl: 'https://app.upgradeshop.ai',
});

export const CartContext = createContext<CartContextValue | null>(null);

/** The stored "Requires" bookkeeping: each key is written only when it holds something, so an unused cart keeps its bytes. */
function requirementFields(state: Pick<CartState, 'declinedRequirements' | 'autoAddedRequirements' | 'requirementLinks'>) {
  return {
    ...(state.declinedRequirements.length > 0 ? { declinedRequirements: state.declinedRequirements } : {}),
    ...(state.autoAddedRequirements.length > 0 ? { autoAddedRequirements: state.autoAddedRequirements } : {}),
    ...(Object.keys(state.requirementLinks).length > 0 ? { requirementLinks: state.requirementLinks } : {}),
  };
}

interface CartProviderProps {
  children: ReactNode;
  storageKey: string;
  /**
   * Dashboard API base URL.
   * Defaults to 'https://app.upgradeshop.ai'.
   * Pass process.env.NEXT_PUBLIC_PLATFORM_URL so staging hits staging API.
   */
  apiBaseUrl?: string;
}

export function CartProvider({
  children,
  storageKey,
  apiBaseUrl = 'https://app.upgradeshop.ai',
}: CartProviderProps) {
  const [state, dispatch] = useReducer(cartReducer, initialCartState);
  const [hydrated, setHydrated] = useState(false);

  // On mount: migrate + load from localStorage (SSR-safe — runs after hydration)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      const { items, composedBundle } = migrateCartStorage(raw);
      const requirementState = readRequirementState(raw);
      if (items.length > 0) {
        dispatch({ type: 'LOAD_ITEMS', items });
      }
      if (composedBundle) {
        dispatch({ type: 'LOAD_COMPOSED_BUNDLE', composedBundle });
      }
      const hasRequirementState =
        requirementState.declined.length > 0 || requirementState.autoAdded.length > 0 || Object.keys(requirementState.links).length > 0;
      if (hasRequirementState) {
        dispatch({
          type: 'LOAD_DECLINED_REQUIREMENTS',
          slugs: requirementState.declined,
          autoAdded: requirementState.autoAdded,
          links: requirementState.links,
        });
      }
      if (items.length > 0 || composedBundle) {
        // Re-save in current format (overwrites any legacy/old-envelope format). The "Requires" bookkeeping is written only
        // when it holds something, so a cart that never used it keeps its stored bytes.
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            items,
            composedBundle,
            ...requirementFields({
              declinedRequirements: requirementState.declined,
              autoAddedRequirements: requirementState.autoAdded,
              requirementLinks: requirementState.links,
            }),
          })
        );
      }
    } catch {
      // localStorage unavailable (SSR, private mode) — proceed with empty cart
    }
    setHydrated(true);
  }, [storageKey]);

  // Persist to localStorage on items/composedBundle change (after hydration only)
  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          items: state.items,
          composedBundle: state.composedBundle,
          ...requirementFields(state),
        })
      );
    } catch {
      // ignore
    }
  }, [state.items, state.composedBundle, state.declinedRequirements, state.autoAddedRequirements, state.requirementLinks, hydrated, storageKey]);

  const addItem = useCallback((slug: string, quantity = 1, variantId?: string) => {
    dispatch({ type: 'ADD_ITEM', slug, quantity, variantId });
  }, []);

  const removeItem = useCallback((slug: string, variantId?: string) => {
    dispatch({ type: 'REMOVE_ITEM', slug, variantId });
  }, []);

  const updateQuantity = useCallback((slug: string, quantity: number, variantId?: string) => {
    dispatch({ type: 'UPDATE_QUANTITY', slug, quantity, variantId });
  }, []);

  const clearCart = useCallback(() => {
    dispatch({ type: 'CLEAR_CART' });
    try { localStorage.removeItem(storageKey); } catch { /* ignore */ }
  }, [storageKey]);

  // Replaces any existing composed-bundle line — a cart holds at most one (checkout
  // accepts a single `composedBundle: { courseIds }` per order).
  const setComposedBundle = useCallback((bundle: ComposedCourseBundleCartItem) => {
    dispatch({ type: 'SET_COMPOSED_BUNDLE', composedBundle: bundle });
  }, []);

  const clearComposedBundle = useCallback(() => {
    dispatch({ type: 'CLEAR_COMPOSED_BUNDLE' });
  }, []);

  const declineRequirement = useCallback((slug: string, requiredBy?: string) => {
    dispatch({ type: 'DECLINE_REQUIREMENT', slug, ...(requiredBy ? { requiredBy } : {}) });
  }, []);

  const addRequiredItem = useCallback((slug: string, requiredBy: string | string[]) => {
    dispatch({ type: 'ADD_REQUIRED_ITEM', slug, requiredBy: Array.isArray(requiredBy) ? requiredBy : [requiredBy] });
  }, []);

  const allowRequirement = useCallback((slug: string) => {
    dispatch({ type: 'ALLOW_REQUIREMENT', slug });
  }, []);

  const setItemComposition = useCallback(
    (slug: string, composition: CartItemComposition | undefined, variantId?: string) => {
      dispatch({ type: 'SET_COMPOSITION', slug, composition, variantId });
    },
    []
  );

  const openCart = useCallback(() => dispatch({ type: 'OPEN_CART' }), []);
  const closeCart = useCallback(() => dispatch({ type: 'CLOSE_CART' }), []);
  const toggleCart = useCallback(() => dispatch({ type: 'TOGGLE_CART' }), []);

  const itemCount = state.items.reduce((sum, i) => sum + i.quantity, 0);

  const value: CartContextValue = {
    items: state.items,
    composedBundle: state.composedBundle,
    isOpen: state.isOpen,
    itemCount,
    addItem,
    removeItem,
    updateQuantity,
    clearCart,
    setComposedBundle,
    clearComposedBundle,
    declinedRequirements: state.declinedRequirements,
    declineRequirement,
    addRequiredItem,
    allowRequirement,
    setItemComposition,
    openCart,
    closeCart,
    toggleCart,
  };

  return (
    <CartConfigContext.Provider value={{ apiBaseUrl }}>
      <CartContext.Provider value={value}>
        {children}
      </CartContext.Provider>
    </CartConfigContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside <CartProvider>');
  return ctx;
}
