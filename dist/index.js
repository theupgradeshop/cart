'use client';
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.ts
var index_exports = {};
__export(index_exports, {
  CartProvider: () => CartProvider,
  buildPrerequisitesBody: () => buildPrerequisitesBody,
  couponsAfterBundleEdit: () => couponsAfterBundleEdit,
  couponsExcludedForEditedBundle: () => couponsExcludedForEditedBundle,
  derivePresetState: () => derivePresetState,
  fixedQuote: () => fixedQuote,
  next: () => next,
  presetOwned: () => presetOwned,
  presetSelection: () => presetSelection,
  quote: () => quote,
  quoteEditedBundle: () => quoteEditedBundle,
  quoteOne: () => quoteOne,
  quotePreset: () => quotePreset,
  resolveCheckoutSelection: () => resolveCheckoutSelection,
  sameSet: () => sameSet,
  toComposedBundleCheckoutFragment: () => toComposedBundleCheckoutFragment,
  toStoreBundlesCheckoutFragment: () => toStoreBundlesCheckoutFragment,
  useBundleOffer: () => useBundleOffer,
  useCart: () => useCart,
  useCartBundlePrice: () => useCartBundlePrice,
  useCartEditedBundlePrice: () => useCartEditedBundlePrice,
  useCartPrerequisites: () => useCartPrerequisites,
  useCartProducts: () => useCartProducts,
  useCartSuggestions: () => useCartSuggestions
});
module.exports = __toCommonJS(index_exports);

// src/cart-context.tsx
var import_react = require("react");

// src/cart-reducer.ts
function itemKey(slug, variantId) {
  return variantId ? `${slug}::${variantId}` : slug;
}
var initialCartState = {
  items: [],
  composedBundle: null,
  declinedRequirements: [],
  autoAddedRequirements: [],
  requirementLinks: {},
  isOpen: false
};
function presentSlugs(items) {
  const present = /* @__PURE__ */ new Set();
  for (const item of items) {
    present.add(item.slug);
    const c = item.composition;
    if (!c) continue;
    present.add(c.bundleSlug);
    for (const i of c.includedItems) present.add(i.slug);
    for (const e of c.extraSlugs ?? []) present.add(e);
  }
  return present;
}
function mergeLinks(links, slug, requiredBy) {
  const known = links[slug] ?? [];
  const merged = Array.from(/* @__PURE__ */ new Set([...known, ...requiredBy.filter(Boolean)]));
  return merged.length === known.length ? links : { ...links, [slug]: merged };
}
function pruneRequirements(state) {
  if (state.items.length === 0) {
    if (state.declinedRequirements.length === 0 && state.autoAddedRequirements.length === 0 && Object.keys(state.requirementLinks).length === 0) return state;
    return { ...state, declinedRequirements: [], autoAddedRequirements: [], requirementLinks: {} };
  }
  const present = presentSlugs(state.items);
  const lapsed = (slug) => {
    const by = state.requirementLinks[slug];
    return by !== void 0 && by.length > 0 && !by.some((s) => present.has(s));
  };
  const declined = state.declinedRequirements.filter((s) => !lapsed(s));
  const autoAdded = state.autoAddedRequirements.filter((s) => present.has(s));
  const links = {};
  for (const [slug, by] of Object.entries(state.requirementLinks)) {
    if (declined.includes(slug) || autoAdded.includes(slug)) links[slug] = by;
  }
  if (declined.length === state.declinedRequirements.length && autoAdded.length === state.autoAddedRequirements.length && Object.keys(links).length === Object.keys(state.requirementLinks).length) {
    return state;
  }
  return { ...state, declinedRequirements: declined, autoAddedRequirements: autoAdded, requirementLinks: links };
}
function afterRemoval(state, nextItems, slug) {
  let next2 = { ...state, items: nextItems };
  if (state.autoAddedRequirements.includes(slug) && !nextItems.some((i) => i.slug === slug)) {
    const by = state.requirementLinks[slug];
    const present = presentSlugs(nextItems);
    const requirerStillHere = nextItems.length > 0 && (by === void 0 || by.length === 0 || by.some((s) => present.has(s)));
    next2 = {
      ...next2,
      autoAddedRequirements: state.autoAddedRequirements.filter((s) => s !== slug),
      ...requirerStillHere && !state.declinedRequirements.includes(slug) ? { declinedRequirements: [...state.declinedRequirements, slug] } : {}
    };
  }
  return pruneRequirements(next2);
}
function cartReducer(state, action) {
  switch (action.type) {
    case "ADD_ITEM": {
      const key = itemKey(action.slug, action.variantId);
      const existing = state.items.find((i) => itemKey(i.slug, i.variantId) === key);
      const wasDeclined = state.declinedRequirements.includes(action.slug);
      const declinedRequirements = wasDeclined ? state.declinedRequirements.filter((s) => s !== action.slug) : state.declinedRequirements;
      const requirementLinks = wasDeclined && !state.autoAddedRequirements.includes(action.slug) && action.slug in state.requirementLinks ? Object.fromEntries(Object.entries(state.requirementLinks).filter(([k]) => k !== action.slug)) : state.requirementLinks;
      if (existing) {
        return {
          ...state,
          declinedRequirements,
          requirementLinks,
          items: state.items.map(
            (i) => itemKey(i.slug, i.variantId) === key ? { ...i, quantity: i.quantity + action.quantity } : i
          )
        };
      }
      return {
        ...state,
        declinedRequirements,
        requirementLinks,
        items: [
          ...state.items,
          { slug: action.slug, quantity: action.quantity, ...action.variantId ? { variantId: action.variantId } : {} }
        ]
      };
    }
    case "REMOVE_ITEM": {
      const key = itemKey(action.slug, action.variantId);
      return afterRemoval(state, state.items.filter((i) => itemKey(i.slug, i.variantId) !== key), action.slug);
    }
    case "UPDATE_QUANTITY": {
      const key = itemKey(action.slug, action.variantId);
      if (action.quantity <= 0) {
        return afterRemoval(state, state.items.filter((i) => itemKey(i.slug, i.variantId) !== key), action.slug);
      }
      return {
        ...state,
        items: state.items.map(
          (i) => itemKey(i.slug, i.variantId) === key ? { ...i, quantity: action.quantity } : i
        )
      };
    }
    case "CLEAR_CART":
      return { ...state, items: [], composedBundle: null, declinedRequirements: [], autoAddedRequirements: [], requirementLinks: {} };
    case "SET_COMPOSITION": {
      const key = itemKey(action.slug, action.variantId);
      const existing = state.items.find((i) => itemKey(i.slug, i.variantId) === key);
      if (existing) {
        return pruneRequirements({
          ...state,
          items: state.items.map((i) => {
            if (itemKey(i.slug, i.variantId) !== key) return i;
            const { composition: _old, ...rest } = i;
            return action.composition ? { ...rest, composition: action.composition } : rest;
          })
        });
      }
      if (!action.composition) return state;
      return {
        ...state,
        items: [
          ...state.items,
          {
            slug: action.slug,
            quantity: 1,
            ...action.variantId ? { variantId: action.variantId } : {},
            composition: action.composition
          }
        ]
      };
    }
    case "DECLINE_REQUIREMENT": {
      const requirementLinks = action.requiredBy ? mergeLinks(state.requirementLinks, action.slug, [action.requiredBy]) : state.requirementLinks;
      const autoAddedRequirements = state.autoAddedRequirements.includes(action.slug) ? state.autoAddedRequirements.filter((s) => s !== action.slug) : state.autoAddedRequirements;
      if (state.declinedRequirements.includes(action.slug) && requirementLinks === state.requirementLinks && autoAddedRequirements === state.autoAddedRequirements) {
        return state;
      }
      return {
        ...state,
        autoAddedRequirements,
        requirementLinks,
        declinedRequirements: state.declinedRequirements.includes(action.slug) ? state.declinedRequirements : [...state.declinedRequirements, action.slug]
      };
    }
    case "ADD_REQUIRED_ITEM": {
      if (state.items.some((i) => i.slug === action.slug)) return state;
      return {
        ...state,
        items: [...state.items, { slug: action.slug, quantity: 1 }],
        autoAddedRequirements: state.autoAddedRequirements.includes(action.slug) ? state.autoAddedRequirements : [...state.autoAddedRequirements, action.slug],
        requirementLinks: mergeLinks(state.requirementLinks, action.slug, action.requiredBy)
      };
    }
    case "ALLOW_REQUIREMENT":
      return state.declinedRequirements.includes(action.slug) ? { ...state, declinedRequirements: state.declinedRequirements.filter((s) => s !== action.slug) } : state;
    case "LOAD_DECLINED_REQUIREMENTS":
      return {
        ...state,
        declinedRequirements: action.slugs,
        autoAddedRequirements: action.autoAdded ?? [],
        requirementLinks: action.links ?? {}
      };
    case "SET_COMPOSED_BUNDLE":
      return { ...state, composedBundle: action.composedBundle };
    case "CLEAR_COMPOSED_BUNDLE":
      return { ...state, composedBundle: null };
    case "LOAD_COMPOSED_BUNDLE":
      return { ...state, composedBundle: action.composedBundle };
    case "OPEN_CART":
      return { ...state, isOpen: true };
    case "CLOSE_CART":
      return { ...state, isOpen: false };
    case "TOGGLE_CART":
      return { ...state, isOpen: !state.isOpen };
    case "LOAD_ITEMS":
      return { ...state, items: action.items };
    default:
      return state;
  }
}

// src/migrate-storage.ts
function isValidComposition(value) {
  if (typeof value !== "object" || value === null) return false;
  const composition = value;
  if (typeof composition.bundleSlug !== "string") return false;
  if (!Array.isArray(composition.includedItems)) return false;
  const itemsOk = composition.includedItems.every(
    (item) => typeof item === "object" && item !== null && typeof item.slug === "string" && typeof item.quantity === "number"
  );
  if (!itemsOk) return false;
  if (composition.editedBundle !== void 0 && composition.editedBundle !== true) return false;
  if (composition.extraSlugs !== void 0) {
    if (composition.editedBundle !== true) return false;
    if (!Array.isArray(composition.extraSlugs) || !composition.extraSlugs.every((s) => typeof s === "string" && s.length > 0)) return false;
  }
  return true;
}
var cleanSlugs = (list) => Array.isArray(list) ? Array.from(new Set(list.filter((s) => typeof s === "string" && s.length > 0))) : [];
function readRequirementState(raw) {
  const empty = { declined: [], autoAdded: [], links: {} };
  if (!raw) return empty;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return empty;
  const envelope = parsed;
  const links = {};
  const rawLinks = envelope.requirementLinks;
  if (typeof rawLinks === "object" && rawLinks !== null && !Array.isArray(rawLinks)) {
    for (const [slug, by] of Object.entries(rawLinks)) {
      const list = cleanSlugs(by);
      if (slug.length > 0 && list.length > 0) links[slug] = list;
    }
  }
  return { declined: cleanSlugs(envelope.declinedRequirements), autoAdded: cleanSlugs(envelope.autoAddedRequirements), links };
}
function isValidComposedBundle(value) {
  if (typeof value !== "object" || value === null) return false;
  const bundle = value;
  if (bundle.kind !== "composed-course-bundle") return false;
  if (typeof bundle.ruleId !== "string") return false;
  if (typeof bundle.title !== "string") return false;
  if (!Array.isArray(bundle.courseIds)) return false;
  return bundle.courseIds.every((id) => typeof id === "string");
}
function claimsEdit(value) {
  return typeof value === "object" && value !== null && ("editedBundle" in value || "extraSlugs" in value);
}
function migrateItemsArray(parsed) {
  if (parsed.length === 0) return [];
  const first = parsed[0];
  if (first.product && typeof first.product.slug === "string") {
    return parsed.filter((item) => {
      const product = item.product;
      return typeof product?.slug === "string" && typeof item.quantity === "number" && item.quantity > 0;
    }).map((item) => {
      const product = item.product;
      const result = {
        slug: product.slug,
        quantity: item.quantity
      };
      if (typeof product.variantId === "string") result.variantId = product.variantId;
      return result;
    });
  }
  if (typeof first.slug === "string" && typeof first.price === "number") {
    return parsed.filter((item) => typeof item.slug === "string" && typeof item.quantity === "number" && item.quantity > 0).map((item) => ({ slug: item.slug, quantity: item.quantity }));
  }
  if (typeof first.slug === "string" && typeof first.quantity === "number") {
    return parsed.filter((item) => typeof item.slug === "string" && typeof item.quantity === "number" && item.quantity > 0).filter((item) => !(claimsEdit(item.composition) && !isValidComposition(item.composition))).map((item) => {
      const result = { slug: item.slug, quantity: item.quantity };
      if (typeof item.variantId === "string") result.variantId = item.variantId;
      if (isValidComposition(item.composition)) result.composition = item.composition;
      return result;
    });
  }
  return [];
}
function migrateCartStorage(raw) {
  if (!raw) return { items: [], composedBundle: null };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { items: [], composedBundle: null };
  }
  if (!Array.isArray(parsed) && typeof parsed === "object" && parsed !== null && Array.isArray(parsed.items)) {
    const envelope = parsed;
    const items = migrateItemsArray(envelope.items);
    const composedBundle = isValidComposedBundle(envelope.composedBundle) ? envelope.composedBundle : null;
    return { items, composedBundle };
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return { items: [], composedBundle: null };
  return { items: migrateItemsArray(parsed), composedBundle: null };
}

// src/cart-context.tsx
var import_jsx_runtime = require("react/jsx-runtime");
var CartConfigContext = (0, import_react.createContext)({
  apiBaseUrl: "https://app.upgradeshop.ai"
});
var CartContext = (0, import_react.createContext)(null);
function requirementFields(state) {
  return {
    ...state.declinedRequirements.length > 0 ? { declinedRequirements: state.declinedRequirements } : {},
    ...state.autoAddedRequirements.length > 0 ? { autoAddedRequirements: state.autoAddedRequirements } : {},
    ...Object.keys(state.requirementLinks).length > 0 ? { requirementLinks: state.requirementLinks } : {}
  };
}
function CartProvider({
  children,
  storageKey,
  apiBaseUrl = "https://app.upgradeshop.ai"
}) {
  const [state, dispatch] = (0, import_react.useReducer)(cartReducer, initialCartState);
  const [hydrated, setHydrated] = (0, import_react.useState)(false);
  (0, import_react.useEffect)(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      const { items, composedBundle } = migrateCartStorage(raw);
      const requirementState = readRequirementState(raw);
      if (items.length > 0) {
        dispatch({ type: "LOAD_ITEMS", items });
      }
      if (composedBundle) {
        dispatch({ type: "LOAD_COMPOSED_BUNDLE", composedBundle });
      }
      const hasRequirementState = requirementState.declined.length > 0 || requirementState.autoAdded.length > 0 || Object.keys(requirementState.links).length > 0;
      if (hasRequirementState) {
        dispatch({
          type: "LOAD_DECLINED_REQUIREMENTS",
          slugs: requirementState.declined,
          autoAdded: requirementState.autoAdded,
          links: requirementState.links
        });
      }
      if (items.length > 0 || composedBundle) {
        localStorage.setItem(
          storageKey,
          JSON.stringify({
            items,
            composedBundle,
            ...requirementFields({
              declinedRequirements: requirementState.declined,
              autoAddedRequirements: requirementState.autoAdded,
              requirementLinks: requirementState.links
            })
          })
        );
      }
    } catch {
    }
    setHydrated(true);
  }, [storageKey]);
  (0, import_react.useEffect)(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          items: state.items,
          composedBundle: state.composedBundle,
          ...requirementFields(state)
        })
      );
    } catch {
    }
  }, [state.items, state.composedBundle, state.declinedRequirements, state.autoAddedRequirements, state.requirementLinks, hydrated, storageKey]);
  const addItem = (0, import_react.useCallback)((slug, quantity = 1, variantId) => {
    dispatch({ type: "ADD_ITEM", slug, quantity, variantId });
  }, []);
  const removeItem = (0, import_react.useCallback)((slug, variantId) => {
    dispatch({ type: "REMOVE_ITEM", slug, variantId });
  }, []);
  const updateQuantity = (0, import_react.useCallback)((slug, quantity, variantId) => {
    dispatch({ type: "UPDATE_QUANTITY", slug, quantity, variantId });
  }, []);
  const clearCart = (0, import_react.useCallback)(() => {
    dispatch({ type: "CLEAR_CART" });
    try {
      localStorage.removeItem(storageKey);
    } catch {
    }
  }, [storageKey]);
  const setComposedBundle = (0, import_react.useCallback)((bundle) => {
    dispatch({ type: "SET_COMPOSED_BUNDLE", composedBundle: bundle });
  }, []);
  const clearComposedBundle = (0, import_react.useCallback)(() => {
    dispatch({ type: "CLEAR_COMPOSED_BUNDLE" });
  }, []);
  const declineRequirement = (0, import_react.useCallback)((slug, requiredBy) => {
    dispatch({ type: "DECLINE_REQUIREMENT", slug, ...requiredBy ? { requiredBy } : {} });
  }, []);
  const addRequiredItem = (0, import_react.useCallback)((slug, requiredBy) => {
    dispatch({ type: "ADD_REQUIRED_ITEM", slug, requiredBy: Array.isArray(requiredBy) ? requiredBy : [requiredBy] });
  }, []);
  const allowRequirement = (0, import_react.useCallback)((slug) => {
    dispatch({ type: "ALLOW_REQUIREMENT", slug });
  }, []);
  const setItemComposition = (0, import_react.useCallback)(
    (slug, composition, variantId) => {
      dispatch({ type: "SET_COMPOSITION", slug, composition, variantId });
    },
    []
  );
  const openCart = (0, import_react.useCallback)(() => dispatch({ type: "OPEN_CART" }), []);
  const closeCart = (0, import_react.useCallback)(() => dispatch({ type: "CLOSE_CART" }), []);
  const toggleCart = (0, import_react.useCallback)(() => dispatch({ type: "TOGGLE_CART" }), []);
  const itemCount = state.items.reduce((sum, i) => sum + i.quantity, 0);
  const value = {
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
    toggleCart
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CartConfigContext.Provider, { value: { apiBaseUrl }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CartContext.Provider, { value, children }) });
}
function useCart() {
  const ctx = (0, import_react.useContext)(CartContext);
  if (!ctx) throw new Error("useCart must be used inside <CartProvider>");
  return ctx;
}

// src/use-cart-products.ts
var import_react2 = require("react");
var productCache = /* @__PURE__ */ new Map();
var CACHE_TTL_MS = 6e4;
var singleProductCache = /* @__PURE__ */ new Map();
async function fetchProductCatalog(apiBaseUrl, domain) {
  const cacheKey = `${apiBaseUrl}::${domain}`;
  const cached = productCache.get(cacheKey);
  const now = Date.now();
  if (cached && !cached.promise && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }
  if (cached?.promise) {
    return cached.promise;
  }
  const promise = fetch(`${apiBaseUrl}/api/public/products?domain=${encodeURIComponent(domain)}`).then((res) => {
    if (!res.ok) throw new Error(`Products API ${res.status}`);
    return res.json();
  }).then((json) => {
    const data = json.products ?? [];
    productCache.set(cacheKey, { data, timestamp: Date.now() });
    return data;
  }).finally(() => {
    const entry = productCache.get(cacheKey);
    if (entry) productCache.set(cacheKey, { ...entry, promise: void 0 });
  });
  productCache.set(cacheKey, {
    data: cached?.data ?? [],
    timestamp: cached?.timestamp ?? 0,
    promise
  });
  return promise;
}
async function fetchProductBySlug(apiBaseUrl, domain, slug) {
  const cacheKey = `${apiBaseUrl}::${domain}::${slug}`;
  const cached = singleProductCache.get(cacheKey);
  const now = Date.now();
  if (cached && !cached.promise && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }
  if (cached?.promise) {
    return cached.promise;
  }
  const promise = fetch(
    `${apiBaseUrl}/api/public/products/${encodeURIComponent(slug)}?domain=${encodeURIComponent(domain)}`
  ).then((res) => {
    if (!res.ok) return null;
    return res.json();
  }).then((json) => {
    const data = json?.product ?? null;
    singleProductCache.set(cacheKey, { data, timestamp: Date.now() });
    return data;
  }).catch(() => {
    singleProductCache.set(cacheKey, { data: null, timestamp: Date.now() });
    return null;
  }).finally(() => {
    const entry = singleProductCache.get(cacheKey);
    if (entry) singleProductCache.set(cacheKey, { ...entry, promise: void 0 });
  });
  singleProductCache.set(cacheKey, {
    data: cached?.data ?? null,
    timestamp: cached?.timestamp ?? 0,
    promise
  });
  return promise;
}
function useCartProducts(domain) {
  const cartCtx = (0, import_react2.useContext)(CartContext);
  const config = (0, import_react2.useContext)(CartConfigContext);
  if (!cartCtx) throw new Error("useCartProducts must be used inside <CartProvider>");
  const { items } = cartCtx;
  const { apiBaseUrl } = config;
  const [products, setProducts] = (0, import_react2.useState)([]);
  const [isLoading, setIsLoading] = (0, import_react2.useState)(false);
  const [error, setError] = (0, import_react2.useState)(null);
  const slugKey = items.map((i) => `${i.slug}${i.variantId ?? ""}`).sort().join(",");
  (0, import_react2.useEffect)(() => {
    let cancelled = false;
    if (items.length === 0) {
      setProducts([]);
      setError(null);
      return;
    }
    setIsLoading(true);
    fetchProductCatalog(apiBaseUrl, domain).then(async (allProducts) => {
      if (cancelled) return;
      const liveMap = new Map(
        allProducts.map((p) => [p.slug, p])
      );
      const missingSlugs = [...new Set(
        items.map((i) => i.slug).filter((slug) => !liveMap.has(slug))
      )];
      if (missingSlugs.length > 0) {
        const fallbackResults = await Promise.all(
          missingSlugs.map((slug) => fetchProductBySlug(apiBaseUrl, domain, slug))
        );
        fallbackResults.forEach((product, i) => {
          if (product) liveMap.set(missingSlugs[i], product);
        });
      }
      if (cancelled) return;
      const merged = items.map((item) => {
        const live = liveMap.get(item.slug);
        if (!live) {
          return {
            slug: item.slug,
            name: item.slug,
            price: 0,
            salePrice: null,
            images: [],
            status: "unavailable",
            quantity: item.quantity,
            variantId: item.variantId
          };
        }
        return {
          slug: live.slug,
          name: live.name,
          price: live.price,
          salePrice: live.salePrice ?? null,
          images: live.images ?? [],
          status: "active",
          variants: live.variants,
          // The catalog list returns snake_case names, the single-product fallback camelCase; one shape out.
          product_type: live.product_type ?? live.productType ?? null,
          contains_physical_product: (live.contains_physical_product ?? live.containsPhysicalProduct) === true,
          quantity: item.quantity,
          variantId: item.variantId
        };
      });
      setProducts(merged);
      setError(null);
    }).catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err : new Error(String(err)));
      setProducts([]);
    }).finally(() => {
      if (!cancelled) setIsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [slugKey, apiBaseUrl, domain]);
  return { products, isLoading, error };
}

// src/use-cart-suggestions.ts
var import_react3 = require("react");
var suggestionCache = /* @__PURE__ */ new Map();
var CACHE_TTL_MS2 = 6e4;
async function fetchSuggestions(apiBaseUrl, domain, productSlugs) {
  const slugParam = productSlugs.join(",");
  const cacheKey = `${apiBaseUrl}::${domain}::${slugParam}`;
  const cached = suggestionCache.get(cacheKey);
  const now = Date.now();
  if (cached && !cached.promise && now - cached.timestamp < CACHE_TTL_MS2) {
    return { style: cached.style, suggestions: cached.data };
  }
  if (cached?.promise) {
    return cached.promise;
  }
  const promise = fetch(
    `${apiBaseUrl}/api/public/cart/suggestions?domain=${encodeURIComponent(domain)}&productSlugs=${encodeURIComponent(slugParam)}`
  ).then((res) => {
    if (!res.ok) throw new Error(`Cart suggestions API ${res.status}`);
    return res.json();
  }).then((json) => {
    const style = json.style ?? "sidebar";
    const suggestions = json.suggestions ?? [];
    suggestionCache.set(cacheKey, { style, data: suggestions, timestamp: Date.now() });
    return { style, suggestions };
  }).finally(() => {
    const entry = suggestionCache.get(cacheKey);
    if (entry) suggestionCache.set(cacheKey, { ...entry, promise: void 0 });
  });
  suggestionCache.set(cacheKey, {
    style: cached?.style ?? "sidebar",
    data: cached?.data ?? [],
    timestamp: cached?.timestamp ?? 0,
    promise
  });
  return promise;
}
function useCartSuggestions(domain) {
  const cartCtx = (0, import_react3.useContext)(CartContext);
  const config = (0, import_react3.useContext)(CartConfigContext);
  if (!cartCtx) throw new Error("useCartSuggestions must be used inside <CartProvider>");
  const { items, addItem, removeItem } = cartCtx;
  const { apiBaseUrl } = config;
  const [suggestions, setSuggestions] = (0, import_react3.useState)([]);
  const [suggestionsStyle, setSuggestionsStyle] = (0, import_react3.useState)("sidebar");
  const [isLoading, setIsLoading] = (0, import_react3.useState)(false);
  const [error, setError] = (0, import_react3.useState)(null);
  const productSlugs = Array.from(new Set(items.map((i) => i.slug))).sort();
  const slugKey = productSlugs.join(",");
  (0, import_react3.useEffect)(() => {
    let cancelled = false;
    if (productSlugs.length === 0) {
      setSuggestions([]);
      setSuggestionsStyle("sidebar");
      setError(null);
      return;
    }
    setIsLoading(true);
    fetchSuggestions(apiBaseUrl, domain, productSlugs).then(({ style, suggestions: data }) => {
      if (cancelled) return;
      setSuggestions(data);
      setSuggestionsStyle(style);
      setError(null);
    }).catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err : new Error(String(err)));
      setSuggestions([]);
    }).finally(() => {
      if (!cancelled) setIsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [slugKey, apiBaseUrl, domain]);
  const applySuggestion = (0, import_react3.useCallback)((s) => {
    if (s.type === "bundle_upgrade") {
      const toRemove = s.bundleItemSlugs?.length ? s.bundleItemSlugs : s.sourceProductSlug ? [s.sourceProductSlug] : [];
      toRemove.forEach((slug) => removeItem(slug));
    }
    addItem(s.product.slug);
  }, [addItem, removeItem]);
  return { suggestions, suggestionsStyle, isLoading, error, applySuggestion };
}

// src/use-cart-prerequisites.ts
var import_react4 = require("react");
var prerequisiteCache = /* @__PURE__ */ new Map();
var refusedProofs = /* @__PURE__ */ new Set();
var CACHE_TTL_MS3 = 6e4;
var EMPTY_RESULT = { missing: [], dependencies: [], requiresMissing: [], requiresDependencies: [] };
function buildPrerequisitesBody(input) {
  return {
    domain: input.domain,
    ...input.productSlugs.length > 0 || !input.bundles || input.bundles.length === 0 ? { productSlugs: input.productSlugs } : {},
    ...input.buyerEmail ? { buyerEmail: input.buyerEmail } : {},
    ...input.bundles && input.bundles.length > 0 ? { bundles: input.bundles } : {},
    ...input.contactId ? { contactId: input.contactId } : {}
  };
}
async function fetchPrerequisites(apiBaseUrl, domain, productSlugs, bundles, buyerEmail, options = {}) {
  const proofKey = `${apiBaseUrl}::${domain}::${options.endpoint ?? ""}::${options.contactId ?? ""}`;
  if (options.contactId && refusedProofs.has(proofKey)) {
    options = { endpoint: options.endpoint };
  }
  const slugParam = productSlugs.join(",");
  const cacheKey = `${apiBaseUrl}::${domain}::${slugParam}::${buyerEmail ?? ""}::${JSON.stringify(bundles)}::${options.contactId ?? ""}::${options.endpoint ?? ""}`;
  const cached = prerequisiteCache.get(cacheKey);
  const now = Date.now();
  if (cached && !cached.promise && now - cached.timestamp < CACHE_TTL_MS3) {
    return cached.data;
  }
  if (cached?.promise) {
    return cached.promise;
  }
  const promise = fetch(options.endpoint ?? `${apiBaseUrl}/api/public/cart/prerequisites`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildPrerequisitesBody({ domain, productSlugs, bundles, buyerEmail, contactId: options.contactId }))
  }).then(async (res) => {
    if (!res.ok) {
      if ((res.status === 401 || res.status === 403) && options.contactId) {
        refusedProofs.add(proofKey);
        return { retried: await fetchPrerequisites(apiBaseUrl, domain, productSlugs, bundles, buyerEmail, { endpoint: options.endpoint }) };
      }
      throw new Error(`Cart prerequisites API ${res.status}`);
    }
    return { json: await res.json() };
  }).then((out) => {
    const data = "retried" in out ? out.retried : {
      missing: out.json.missing ?? [],
      dependencies: out.json.dependencies ?? [],
      requiresMissing: (out.json.requiresMissing ?? []).map((entry) => ({ ...entry, mayAlreadyOwn: entry.mayAlreadyOwn === true })),
      requiresDependencies: out.json.requiresDependencies ?? []
    };
    prerequisiteCache.set(cacheKey, { data, timestamp: Date.now() });
    return data;
  }).finally(() => {
    const entry = prerequisiteCache.get(cacheKey);
    if (entry) prerequisiteCache.set(cacheKey, { ...entry, promise: void 0 });
  });
  prerequisiteCache.set(cacheKey, {
    data: cached?.data ?? EMPTY_RESULT,
    timestamp: cached?.timestamp ?? 0,
    promise
  });
  return promise;
}
function editedBundlesOf(items) {
  const bySlug = /* @__PURE__ */ new Map();
  for (const item of items) {
    const c = item.composition;
    if (!c?.editedBundle || bySlug.has(c.bundleSlug)) continue;
    bySlug.set(c.bundleSlug, {
      slug: c.bundleSlug,
      itemSlugs: Array.from(new Set(c.includedItems.map((i) => i.slug))).sort(),
      extraSlugs: Array.from(new Set(c.extraSlugs ?? [])).sort()
    });
  }
  return Array.from(bySlug.values()).sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
}
function heldSlugsOf(items) {
  const held = /* @__PURE__ */ new Set();
  for (const item of items) {
    held.add(item.slug);
    if (item.composition?.editedBundle) {
      held.add(item.composition.bundleSlug);
      for (const extra of item.composition.extraSlugs ?? []) held.add(extra);
    }
  }
  return held;
}
function slugsToAdd(entries, alreadyAdded) {
  const out = [];
  for (const entry of entries) {
    const slug = entry.prerequisite.slug;
    if (!alreadyAdded.has(slug) && !out.includes(slug)) out.push(slug);
  }
  return out;
}
function useCartPrerequisites(domain, buyerEmail, options) {
  const cartCtx = (0, import_react4.useContext)(CartContext);
  const config = (0, import_react4.useContext)(CartConfigContext);
  if (!cartCtx) throw new Error("useCartPrerequisites must be used inside <CartProvider>");
  const { items, addItem, addRequiredItem, declinedRequirements, declineRequirement } = cartCtx;
  const { apiBaseUrl } = config;
  const endpoint = options?.endpoint;
  const contactId = endpoint ? options?.contactId : void 0;
  const [missing, setMissing] = (0, import_react4.useState)([]);
  const [autoAdded, setAutoAdded] = (0, import_react4.useState)([]);
  const [dependencies, setDependencies] = (0, import_react4.useState)([]);
  const [rawRequiresMissing, setRawRequiresMissing] = (0, import_react4.useState)([]);
  const [requiresAutoAdded, setRequiresAutoAdded] = (0, import_react4.useState)([]);
  const [requiresDependencies, setRequiresDependencies] = (0, import_react4.useState)([]);
  const [isLoading, setIsLoading] = (0, import_react4.useState)(false);
  const [error, setError] = (0, import_react4.useState)(null);
  const autoAddedSlugsRef = (0, import_react4.useRef)(/* @__PURE__ */ new Set());
  const pendingDeclinesRef = (0, import_react4.useRef)(/* @__PURE__ */ new Set());
  for (const slug of declinedRequirements) pendingDeclinesRef.current.delete(slug);
  const declinedRef = (0, import_react4.useRef)(declinedRequirements);
  declinedRef.current = [...declinedRequirements, ...Array.from(pendingDeclinesRef.current)];
  const itemsRef = (0, import_react4.useRef)(items);
  itemsRef.current = items;
  const requiredPairsRef = (0, import_react4.useRef)([]);
  const bundles = editedBundlesOf(items);
  const productSlugs = Array.from(new Set(items.filter((i) => !i.composition?.editedBundle).map((i) => i.slug))).sort();
  const slugKey = `${productSlugs.join(",")}${bundles.length > 0 ? `|${JSON.stringify(bundles)}` : ""}`;
  (0, import_react4.useEffect)(() => {
    let cancelled = false;
    if (productSlugs.length === 0 && bundles.length === 0) {
      setMissing([]);
      setAutoAdded([]);
      setDependencies([]);
      setRawRequiresMissing([]);
      setRequiresAutoAdded([]);
      setRequiresDependencies([]);
      requiredPairsRef.current = [];
      setError(null);
      return;
    }
    setIsLoading(true);
    fetchPrerequisites(apiBaseUrl, domain, productSlugs, bundles, buyerEmail, { contactId, endpoint }).then(({ missing: data, dependencies: deps, requiresMissing: soft, requiresDependencies: softDeps }) => {
      if (cancelled) return;
      setMissing(data);
      setDependencies(deps);
      setRawRequiresMissing(soft);
      setRequiresDependencies(softDeps);
      const heldNow = heldSlugsOf(itemsRef.current);
      requiredPairsRef.current = softDeps.filter((pair) => heldNow.has(pair.prerequisite.slug));
      setError(null);
      const hardSlugs = slugsToAdd(data, autoAddedSlugsRef.current);
      if (hardSlugs.length > 0) {
        const toAdd = data.filter((entry) => hardSlugs.includes(entry.prerequisite.slug));
        hardSlugs.forEach((slug) => {
          autoAddedSlugsRef.current.add(slug);
          addItem(slug, 1);
        });
        setAutoAdded((prev) => [...prev, ...toAdd]);
      }
      const softCandidates = soft.filter((entry) => !declinedRef.current.includes(entry.prerequisite.slug));
      const softSlugs = slugsToAdd(softCandidates, autoAddedSlugsRef.current);
      if (softSlugs.length > 0) {
        const softToAdd = softCandidates.filter((entry) => softSlugs.includes(entry.prerequisite.slug));
        softSlugs.forEach((slug) => {
          autoAddedSlugsRef.current.add(slug);
          addRequiredItem(slug, softToAdd.filter((e) => e.prerequisite.slug === slug).map((e) => e.product.slug));
        });
        setRequiresAutoAdded((prev) => [...prev, ...softToAdd]);
        requiredPairsRef.current = [
          ...requiredPairsRef.current,
          ...softToAdd.map(({ product, prerequisite }) => ({ product, prerequisite }))
        ];
      }
    }).catch((err) => {
      if (cancelled) return;
      setError(err instanceof Error ? err : new Error(String(err)));
      setMissing([]);
      setDependencies([]);
      setRawRequiresMissing([]);
      setRequiresDependencies([]);
      requiredPairsRef.current = [];
    }).finally(() => {
      if (!cancelled) setIsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [slugKey, apiBaseUrl, domain, buyerEmail, contactId, endpoint]);
  (0, import_react4.useEffect)(() => {
    if (requiredPairsRef.current.length === 0) return;
    const held = heldSlugsOf(items);
    const stillPaired = [];
    for (const pair of requiredPairsRef.current) {
      if (held.has(pair.prerequisite.slug)) {
        stillPaired.push(pair);
      } else if (held.has(pair.product.slug)) {
        pendingDeclinesRef.current.add(pair.prerequisite.slug);
        declinedRef.current = [...declinedRef.current, pair.prerequisite.slug];
        declineRequirement(pair.prerequisite.slug, pair.product.slug);
      }
    }
    requiredPairsRef.current = stillPaired;
  }, [items, declineRequirement]);
  const requiresMissing = rawRequiresMissing.filter((entry) => !declinedRequirements.includes(entry.prerequisite.slug));
  const dependentsOf = (0, import_react4.useCallback)(
    (slug) => {
      const seenIds = /* @__PURE__ */ new Set();
      const dependents = [];
      for (const entry of dependencies) {
        if (entry.prerequisite.slug !== slug) continue;
        if (seenIds.has(entry.product.id)) continue;
        seenIds.add(entry.product.id);
        dependents.push(entry.product);
      }
      return dependents;
    },
    [dependencies]
  );
  return {
    missing,
    autoAdded,
    dependencies,
    dependentsOf,
    requiresMissing,
    requiresAutoAdded,
    requiresDependencies,
    isLoading,
    error
  };
}

// src/use-cart-bundle-price.ts
var import_react5 = require("react");
var bundlePriceCache = /* @__PURE__ */ new Map();
var CACHE_TTL_MS4 = 6e4;
function compositionKey(bundleSlug, includedItems) {
  const itemsPart = includedItems.map((i) => `${i.slug}:${i.quantity}`).sort().join(",");
  return `${bundleSlug}::${itemsPart}`;
}
async function fetchBundlePrice(apiBaseUrl, domain, composition) {
  const cacheKey = `${apiBaseUrl}::${domain}::${compositionKey(composition.bundleSlug, composition.includedItems)}`;
  const cached = bundlePriceCache.get(cacheKey);
  const now = Date.now();
  if (cached?.data && !cached.promise && now - cached.timestamp < CACHE_TTL_MS4) {
    return cached.data;
  }
  if (cached?.promise) {
    return cached.promise;
  }
  const items = composition.includedItems.map((i) => ({ productSlug: i.slug, quantity: i.quantity }));
  const promise = fetch(`${apiBaseUrl}/api/public/store/bundle-rules/price`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ domain, items })
  }).then((res) => {
    if (!res.ok) throw new Error(`Bundle price API ${res.status}`);
    return res.json();
  }).then((json) => {
    const data = {
      totalMinor: json.totalMinor ?? 0,
      discountMinor: json.discountMinor ?? 0,
      appliedRuleId: json.appliedRuleId ?? null,
      appliedRuleName: json.appliedRuleName ?? null,
      basis: json.basis ?? null,
      suppressionReason: json.suppressionReason ?? null
    };
    bundlePriceCache.set(cacheKey, { data, timestamp: Date.now() });
    return data;
  }).finally(() => {
    const entry = bundlePriceCache.get(cacheKey);
    if (entry) bundlePriceCache.set(cacheKey, { ...entry, promise: void 0 });
  });
  bundlePriceCache.set(cacheKey, {
    data: cached?.data,
    timestamp: cached?.timestamp ?? 0,
    promise
  });
  return promise;
}
function useCartBundlePrice(domain) {
  const cartCtx = (0, import_react5.useContext)(CartContext);
  const config = (0, import_react5.useContext)(CartConfigContext);
  if (!cartCtx) throw new Error("useCartBundlePrice must be used inside <CartProvider>");
  const { items } = cartCtx;
  const { apiBaseUrl } = config;
  const priceableLines = items.filter((i) => i.composition && !i.composition.editedBundle);
  const [results, setResults] = (0, import_react5.useState)(/* @__PURE__ */ new Map());
  const [loadingKeys, setLoadingKeys] = (0, import_react5.useState)(/* @__PURE__ */ new Set());
  const [error, setError] = (0, import_react5.useState)(null);
  const compKey = priceableLines.map((i) => compositionKey(i.composition.bundleSlug, i.composition.includedItems)).sort().join("|");
  (0, import_react5.useEffect)(() => {
    let cancelled = false;
    if (priceableLines.length === 0) {
      setLoadingKeys(/* @__PURE__ */ new Set());
      return;
    }
    const byContent = /* @__PURE__ */ new Map();
    for (const item of priceableLines) {
      const key = compositionKey(item.composition.bundleSlug, item.composition.includedItems);
      if (!byContent.has(key)) byContent.set(key, item.composition);
    }
    setLoadingKeys(new Set(byContent.keys()));
    for (const [key, composition] of byContent) {
      fetchBundlePrice(apiBaseUrl, domain, composition).then((data) => {
        if (cancelled) return;
        setResults((prev) => {
          const next2 = new Map(prev);
          next2.set(key, data);
          return next2;
        });
        setError(null);
      }).catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error(String(err)));
      }).finally(() => {
        if (cancelled) return;
        setLoadingKeys((prev) => {
          const next2 = new Set(prev);
          next2.delete(key);
          return next2;
        });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [compKey, apiBaseUrl, domain]);
  const priceFor = (slug, variantId) => {
    const key = itemKey(slug, variantId);
    const line = items.find((i) => itemKey(i.slug, i.variantId) === key);
    if (!line?.composition || line.composition.editedBundle) return { status: "not-composed" };
    const contentKey = compositionKey(line.composition.bundleSlug, line.composition.includedItems);
    const result = results.get(contentKey);
    if (result) return { status: "priced", result };
    return { status: "not-loaded" };
  };
  return { priceFor, isLoading: loadingKeys.size > 0, error };
}

// src/use-cart-edited-bundle-price.ts
var import_react6 = require("react");
var editedPriceCache = /* @__PURE__ */ new Map();
var CACHE_TTL_MS5 = 6e4;
function selectionKey(bundleSlug, items, extraSlugs) {
  const kept = items.map((i) => `${i.slug}:${i.quantity}`).sort().join(",");
  return `${bundleSlug}::${kept}::${[...extraSlugs].sort().join(",")}`;
}
function compositionKeyOf(c) {
  return selectionKey(c.bundleSlug, c.includedItems, c.extraSlugs ?? []);
}
var isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
function parseResult(json) {
  const total = json.totalMinor;
  const whole = json.wholeTotalMinor;
  if (typeof total !== "number" || !Number.isFinite(total) || typeof whole !== "number" || !Number.isFinite(whole)) {
    throw new Error("Edited bundle price: malformed answer");
  }
  const lines = Array.isArray(json.lines) ? json.lines.filter((l) => l && typeof l.productSlug === "string").map((l) => ({
    productSlug: l.productSlug,
    productId: typeof l.productId === "string" ? l.productId : "",
    role: l.role === "bundle" || l.role === "extra" ? l.role : "item",
    quantity: typeof l.quantity === "number" ? l.quantity : 1,
    effectiveUnitMinor: typeof l.effectiveUnitMinor === "number" ? l.effectiveUnitMinor : 0,
    unitChargedMinor: typeof l.unitChargedMinor === "number" ? l.unitChargedMinor : 0,
    chargedTotalMinor: typeof l.chargedTotalMinor === "number" ? l.chargedTotalMinor : 0
  })) : [];
  return {
    kind: json.kind === "edited" ? "edited" : "whole",
    totalMinor: total,
    wholeTotalMinor: whole,
    couponsApply: json.couponsApply === true,
    removedProductIds: isStringArray(json.removedProductIds) ? json.removedProductIds : [],
    lines
  };
}
function parseRefusal(status, json) {
  const b = json && typeof json === "object" ? json : {};
  if (status === 400 && b.code === "bundle_selection_invalid") {
    return {
      code: "bundle_selection_invalid",
      reason: typeof b.reason === "string" ? b.reason : "input_invalid",
      ...isStringArray(b.ids) ? { ids: b.ids } : {}
    };
  }
  if (status === 409 && b.code === "bundle_edit_unavailable" && typeof b.wholeTotalMinor === "number" && Number.isFinite(b.wholeTotalMinor)) {
    return { code: "bundle_edit_unavailable", wholeTotalMinor: b.wholeTotalMinor };
  }
  if (status === 400 && b.code === "product_unavailable") {
    return { code: "product_unavailable", items: isStringArray(b.items) ? b.items : [] };
  }
  if (status >= 400 && status < 500 && status !== 408) {
    return { code: "unavailable", status, ...typeof b.code === "string" ? { serverCode: b.code } : {} };
  }
  return null;
}
function forgetQuote(apiBaseUrl, domain, composition) {
  editedPriceCache.delete(`${apiBaseUrl}::${domain}::${selectionKey(composition.bundleSlug, composition.includedItems, Array.from(new Set(composition.extraSlugs ?? [])))}`);
}
async function quoteEditedBundle(input) {
  const extraSlugs = Array.from(new Set(input.extraSlugs ?? []));
  const cacheKey = `${input.apiBaseUrl}::${input.domain}::${selectionKey(input.bundleSlug, input.items, extraSlugs)}`;
  const cached = editedPriceCache.get(cacheKey);
  const now = Date.now();
  if (cached?.data && !cached.promise && now - cached.timestamp < CACHE_TTL_MS5) {
    return { status: "priced", result: cached.data };
  }
  if (cached?.promise) return cached.promise;
  const promise = fetch(`${input.apiBaseUrl}/api/public/store/bundle-rules/price`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      domain: input.domain,
      bundleSlug: input.bundleSlug,
      items: input.items.map((i) => ({ productSlug: i.slug, quantity: i.quantity })),
      ...extraSlugs.length > 0 ? { extraSlugs } : {}
    })
  }).then(async (res) => {
    let json = null;
    try {
      json = await res.json();
    } catch {
    }
    if (!res.ok) {
      const refusal = parseRefusal(res.status, json);
      if (refusal) return { status: "refused", refusal };
      throw new Error(`Edited bundle price API ${res.status}`);
    }
    const result = parseResult(json && typeof json === "object" ? json : {});
    editedPriceCache.set(cacheKey, { data: result, timestamp: Date.now() });
    return { status: "priced", result };
  }).finally(() => {
    const entry = editedPriceCache.get(cacheKey);
    if (entry) {
      if (entry.data) editedPriceCache.set(cacheKey, { ...entry, promise: void 0 });
      else editedPriceCache.delete(cacheKey);
    }
  });
  editedPriceCache.set(cacheKey, { data: cached?.data, timestamp: cached?.timestamp ?? 0, promise });
  return promise;
}
function useCartEditedBundlePrice(domain) {
  const cartCtx = (0, import_react6.useContext)(CartContext);
  const config = (0, import_react6.useContext)(CartConfigContext);
  if (!cartCtx) throw new Error("useCartEditedBundlePrice must be used inside <CartProvider>");
  const { items } = cartCtx;
  const { apiBaseUrl } = config;
  const editedLines = items.filter((i) => i.composition?.editedBundle && i.composition.includedItems.length > 0);
  const [outcomes, setOutcomes] = (0, import_react6.useState)(/* @__PURE__ */ new Map());
  const [loadingKeys, setLoadingKeys] = (0, import_react6.useState)(/* @__PURE__ */ new Set());
  const [error, setError] = (0, import_react6.useState)(null);
  const compKey = editedLines.map((i) => compositionKeyOf(i.composition)).sort().join("|");
  const [refreshTick, setRefreshTick] = (0, import_react6.useState)(0);
  (0, import_react6.useEffect)(() => {
    let cancelled = false;
    if (editedLines.length === 0) {
      setLoadingKeys(/* @__PURE__ */ new Set());
      return;
    }
    const byContent = /* @__PURE__ */ new Map();
    for (const line of editedLines) {
      const key = compositionKeyOf(line.composition);
      if (!byContent.has(key)) byContent.set(key, line.composition);
    }
    setLoadingKeys(new Set(byContent.keys()));
    for (const [key, composition] of byContent) {
      quoteEditedBundle({
        apiBaseUrl,
        domain,
        bundleSlug: composition.bundleSlug,
        items: composition.includedItems,
        extraSlugs: composition.extraSlugs
      }).then((outcome) => {
        if (cancelled) return;
        setOutcomes((prev) => {
          const next2 = new Map(prev);
          next2.set(key, outcome);
          return next2;
        });
        setError(null);
      }).catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err : new Error(String(err)));
      }).finally(() => {
        if (cancelled) return;
        setLoadingKeys((prev) => {
          const next2 = new Set(prev);
          next2.delete(key);
          return next2;
        });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [compKey, apiBaseUrl, domain, refreshTick]);
  const refresh = (0, import_react6.useCallback)(
    (slug, variantId) => {
      const key = itemKey(slug, variantId);
      const line = items.find((i) => itemKey(i.slug, i.variantId) === key);
      if (!line?.composition?.editedBundle) return;
      forgetQuote(apiBaseUrl, domain, line.composition);
      const contentKey = compositionKeyOf(line.composition);
      setOutcomes((prev) => {
        if (!prev.has(contentKey)) return prev;
        const next2 = new Map(prev);
        next2.delete(contentKey);
        return next2;
      });
      setRefreshTick((n) => n + 1);
    },
    [items, apiBaseUrl, domain]
  );
  const priceFor = (slug, variantId) => {
    const key = itemKey(slug, variantId);
    const line = items.find((i) => itemKey(i.slug, i.variantId) === key);
    if (!line?.composition?.editedBundle) return { status: "not-edited" };
    const outcome = outcomes.get(compositionKeyOf(line.composition));
    return outcome ?? { status: "not-loaded" };
  };
  return { priceFor, refresh, isLoading: loadingKeys.size > 0, error };
}

// src/bundle-coupons.ts
function couponsExcludedForEditedBundle(entry) {
  return entry.status === "priced" && !entry.result.couponsApply;
}
function couponsAfterBundleEdit(input) {
  let changedBundleExcluded = false;
  let couponableLine = false;
  for (const line of input.items) {
    if (!line.composition) {
      couponableLine = true;
      continue;
    }
    if (line.composition.editedBundle) {
      const entry = input.editedPriceFor(line.slug, line.variantId);
      if (couponsExcludedForEditedBundle(entry)) changedBundleExcluded = true;
      else couponableLine = true;
      continue;
    }
  }
  const codes = input.appliedCodes;
  if (codes.length === 0 || couponableLine || input.items.length === 0) {
    return { stillFit: [...codes], noLongerFit: [], reason: null, changedBundleExcluded };
  }
  return {
    stillFit: [],
    noLongerFit: [...codes],
    reason: changedBundleExcluded ? "only_changed_bundles" : "only_composed_bundles",
    changedBundleExcluded
  };
}

// src/composed-bundle.ts
function toComposedBundleCheckoutFragment(composedBundle) {
  if (!composedBundle) return void 0;
  return { composedBundle: { courseIds: composedBundle.courseIds } };
}

// src/store-bundles-checkout.ts
function toStoreBundlesCheckoutFragment(cartItems, priceFor, editedPriceFor) {
  const composed = cartItems.filter((i) => i.composition);
  if (composed.length === 0) return { ok: true, items: cartItems, storeBundles: void 0 };
  const storeBundles = [];
  for (const line of composed) {
    if (line.quantity !== 1) return { ok: false, reason: "composed_quantity_unsupported" };
    const composition = line.composition;
    if (composition.editedBundle) {
      const entry = editedPriceFor ? editedPriceFor(line.slug, line.variantId) : { status: "not-loaded" };
      if (entry.status === "refused") {
        return {
          ok: false,
          reason: "edited_bundle_refused",
          slug: line.slug,
          ...line.variantId ? { variantId: line.variantId } : {},
          refusal: entry.refusal
        };
      }
      if (entry.status !== "priced") return { ok: false, reason: "price_not_loaded" };
      const extras = Array.from(new Set(composition.extraSlugs ?? []));
      storeBundles.push({
        items: composition.includedItems.map((i) => ({ productSlug: i.slug, quantity: i.quantity })),
        expectedTotalMinor: entry.result.totalMinor,
        bundleSlug: composition.bundleSlug,
        ...extras.length > 0 ? { extras } : {}
      });
      continue;
    }
    const priced = priceFor(line.slug, line.variantId);
    if (priced.status !== "priced") return { ok: false, reason: "price_not_loaded" };
    storeBundles.push({
      items: composition.includedItems.map((i) => ({ productSlug: i.slug, quantity: i.quantity })),
      expectedTotalMinor: priced.result.totalMinor
    });
  }
  return { ok: true, items: cartItems.filter((i) => !i.composition), storeBundles };
}

// src/bundle-engine.ts
function isEligible(offer, id) {
  return offer.eligible.includes(id);
}
function pickHighestTier(tiers, size) {
  let best = null;
  for (const tier of tiers) {
    if (tier.count <= size && (best === null || tier.count > best.count)) best = tier;
  }
  return best;
}
function pickExactTier(tiers, size) {
  return tiers.find((t) => t.count === size) ?? null;
}
function rawCandidate(offer, pickedIds, ownIds, coursesById) {
  const size = pickedIds.length + ownIds.length;
  if (size < offer.min || size > offer.max) return null;
  if (![...pickedIds, ...ownIds].every((id) => isEligible(offer, id))) return null;
  const fullMinor = pickedIds.reduce((sum, id) => sum + coursesById[id].listPriceMinor, 0);
  switch (offer.scheme) {
    case "tiered_by_count": {
      const tier = pickHighestTier(offer.tiers, size);
      const discountMinor = tier ? Math.round(fullMinor * tier.percentOff / 100) : 0;
      return {
        ruleId: offer.id,
        totalMinor: fullMinor - discountMinor,
        discountMinor,
        basis: { scheme: "tiered_by_count", tier }
      };
    }
    case "flat_percentage": {
      const discountMinor = Math.round(fullMinor * offer.percentOff / 100);
      return {
        ruleId: offer.id,
        totalMinor: fullMinor - discountMinor,
        discountMinor,
        basis: { scheme: "flat_percentage", percentOff: offer.percentOff }
      };
    }
    case "fixed_price_per_tier": {
      const tier = pickExactTier(offer.tiers, size);
      if (!tier) {
        const lo = offer.tiers.filter((t) => t.count < size).sort((a, b) => b.count - a.count)[0] ?? null;
        const hi = offer.tiers.filter((t) => t.count > size && t.count <= offer.max).sort((a, b) => a.count - b.count)[0] ?? null;
        return { lo, hi };
      }
      return {
        ruleId: offer.id,
        totalMinor: tier.fixedPriceMinor,
        discountMinor: fullMinor - tier.fixedPriceMinor,
        basis: { scheme: "fixed_price_per_tier", tier }
      };
    }
    case "per_course_contribution": {
      const perItemMinor = {};
      let totalMinor = 0;
      for (const id of pickedIds) {
        const price = offer.coursePricesMinor[id] ?? coursesById[id].listPriceMinor;
        perItemMinor[id] = price;
        totalMinor += price;
      }
      return {
        ruleId: offer.id,
        totalMinor,
        discountMinor: fullMinor - totalMinor,
        basis: { scheme: "per_course_contribution", perItemMinor }
      };
    }
  }
}
function isGap(x) {
  return x !== null && !("ruleId" in x);
}
function guard(winner, fullMinor) {
  if (winner === null) {
    return { totalMinor: fullMinor, discountMinor: 0, appliedRuleId: null, basis: null };
  }
  if (winner.totalMinor < 0 || winner.discountMinor <= 0) {
    return { totalMinor: fullMinor, discountMinor: 0, appliedRuleId: null, basis: null };
  }
  return {
    totalMinor: winner.totalMinor,
    discountMinor: winner.discountMinor,
    appliedRuleId: winner.ruleId,
    basis: winner.basis
  };
}
function quoteOne(offer, sel, owned, coursesById) {
  const own = owned.filter((id) => isEligible(offer, id));
  const picked = sel.filter((id) => isEligible(offer, id) && !own.includes(id));
  const count = picked.length + own.length;
  const fullMinor = picked.reduce((sum, id) => sum + coursesById[id].listPriceMinor, 0);
  const short = Math.max(0, offer.min - count);
  const atMax = count >= offer.max;
  const base = {
    count,
    own,
    picked,
    fullMinor,
    payMinor: fullMinor,
    offMinor: 0,
    pct: 0,
    valid: false,
    short,
    atMax,
    noSaving: false,
    basis: null,
    wonOfferId: null,
    gap: null
  };
  if (count < offer.min || count > offer.max) return base;
  const raw = rawCandidate(offer, picked, own, coursesById);
  if (isGap(raw)) return { ...base, gap: raw };
  const guarded = guard(raw, fullMinor);
  const noSaving = guarded.appliedRuleId === null;
  return {
    ...base,
    valid: true,
    basis: guarded.basis,
    noSaving,
    payMinor: guarded.totalMinor,
    offMinor: fullMinor - guarded.totalMinor,
    pct: fullMinor > 0 ? Math.round((fullMinor - guarded.totalMinor) / fullMinor * 100) : 0
  };
}
function quote(offer, alts, sel, owned, coursesById) {
  const own = owned.filter((id) => isEligible(offer, id));
  const picked = sel.filter((id) => isEligible(offer, id) && !own.includes(id));
  const count = picked.length + own.length;
  const fullMinor = picked.reduce((sum, id) => sum + coursesById[id].listPriceMinor, 0);
  const short = Math.max(0, offer.min - count);
  const atMax = count >= offer.max;
  const base = {
    count,
    own,
    picked,
    fullMinor,
    payMinor: fullMinor,
    offMinor: 0,
    pct: 0,
    valid: false,
    short,
    atMax,
    noSaving: false,
    basis: null,
    wonOfferId: null,
    gap: null
  };
  if (count < offer.min || count > offer.max) return base;
  const primaryRaw = rawCandidate(offer, picked, own, coursesById);
  if (isGap(primaryRaw)) return { ...base, gap: primaryRaw };
  const allSelected = [...picked, ...own];
  const candidates = [];
  if (primaryRaw !== null) candidates.push(primaryRaw);
  for (const alt of alts) {
    if (!allSelected.every((id) => isEligible(alt, id))) continue;
    const altRaw = rawCandidate(alt, picked, own, coursesById);
    if (altRaw !== null && !isGap(altRaw)) candidates.push(altRaw);
  }
  let winner = null;
  for (const candidate of candidates) {
    if (winner === null || candidate.totalMinor < winner.totalMinor || candidate.totalMinor === winner.totalMinor && candidate.ruleId < winner.ruleId) {
      winner = candidate;
    }
  }
  const guarded = guard(winner, fullMinor);
  const noSaving = guarded.appliedRuleId === null;
  const wonOfferId = guarded.appliedRuleId !== null && guarded.appliedRuleId !== offer.id ? guarded.appliedRuleId : null;
  return {
    ...base,
    valid: true,
    basis: guarded.basis,
    noSaving,
    payMinor: guarded.totalMinor,
    offMinor: fullMinor - guarded.totalMinor,
    pct: fullMinor > 0 ? Math.round((fullMinor - guarded.totalMinor) / fullMinor * 100) : 0,
    wonOfferId
  };
}
function next(offer, alts, q, sel, owned, coursesById) {
  if (!q.valid || q.atMax) return null;
  if (offer.scheme === "tiered_by_count") {
    const nx = offer.tiers.filter((t) => t.count > q.count && t.count <= offer.max).sort((a, b) => a.count - b.count)[0];
    if (!nx) return null;
    const add = nx.count - q.count;
    let mMinor = null;
    if (add === 1) {
      const rest = offer.eligible.filter((id) => !sel.includes(id) && !owned.includes(id));
      const costs = rest.map((id) => {
        const withId = quote(offer, alts, [...sel, id], owned, coursesById);
        return withId.payMinor - q.payMinor;
      });
      if (costs.length > 0) mMinor = Math.min(...costs);
    }
    return { kind: "tier", add, to: nx.percentOff, n: nx.count, mMinor };
  }
  if (offer.scheme === "fixed_price_per_tier") {
    const nx = offer.tiers.filter((t) => t.count > q.count && t.count <= offer.max).sort((a, b) => a.count - b.count)[0];
    if (!nx) return null;
    return { kind: "set", add: nx.count - q.count, n: nx.count, priceMinor: nx.fixedPriceMinor };
  }
  return null;
}
function fixedQuote(offer, coursesById) {
  const fullMinor = offer.ids.reduce((sum, id) => sum + coursesById[id].listPriceMinor, 0);
  const payMinor = Math.min(offer.priceMinor, fullMinor);
  const offMinor = fullMinor - payMinor;
  return {
    fixed: true,
    count: offer.ids.length,
    picked: offer.ids,
    fullMinor,
    payMinor,
    offMinor,
    pct: fullMinor > 0 ? Math.round(offMinor / fullMinor * 100) : 0,
    valid: true,
    noSaving: payMinor >= fullMinor
  };
}

// src/use-bundle-offer.ts
var import_react7 = require("react");

// src/bundle-presets.ts
function sameSet(a, b) {
  return a.length === b.length && a.every((x) => b.includes(x));
}
function presetSelection(preset, owned) {
  return preset.ids.filter((id) => !owned.includes(id));
}
function presetOwned(preset, owned) {
  return preset.swap ? owned : owned.filter((id) => preset.ids.includes(id));
}
function derivePresetState(params) {
  const { presets, preset, sel, owned } = params;
  const act = presets.find((p) => p.id === preset) ?? null;
  const locked = !!act && !act.swap;
  const pSel = act ? presetSelection(act, owned) : [];
  const mine = !!act && act.swap && !sameSet(sel, pSel);
  return { act, locked, pSel, mine };
}
function quotePreset(offer, alts, preset, owned, courses) {
  return quote(offer, alts, preset.ids, presetOwned(preset, owned), courses);
}
function resolveCheckoutSelection(params) {
  const { act, locked } = derivePresetState(params);
  if (act && locked) return act.ids;
  return [...params.quote.own, ...params.quote.picked];
}

// src/use-bundle-offer.ts
function useBundleOffer(url) {
  const [state, setState] = (0, import_react7.useState)({ status: "loading" });
  const [sel, setSelState] = (0, import_react7.useState)([]);
  const [preset, setPresetState] = (0, import_react7.useState)(null);
  const requestIdRef = (0, import_react7.useRef)(0);
  (0, import_react7.useEffect)(() => {
    let cancelled = false;
    const requestId = ++requestIdRef.current;
    setState({ status: "loading" });
    setSelState([]);
    setPresetState(null);
    fetch(url).then((res) => {
      if (!res.ok) throw new Error(`Bundle offer fetch failed: ${res.status}`);
      return res.json();
    }).then((json) => {
      if (cancelled || requestIdRef.current !== requestId) return;
      setState({ ...json, status: json.status });
    }).catch((err) => {
      if (cancelled || requestIdRef.current !== requestId) return;
      setState({ status: "error", error: err instanceof Error ? err : new Error(String(err)) });
    });
    return () => {
      cancelled = true;
    };
  }, [url]);
  const coursesById = (0, import_react7.useMemo)(() => {
    if (state.status !== "live" && state.status !== "draft" && state.status !== "gone") return {};
    const map = {};
    for (const c of state.courses) map[c.id] = c;
    return map;
  }, [state]);
  const offer = state.status === "live" || state.status === "draft" || state.status === "gone" ? state.offer : null;
  const alts = state.status === "live" || state.status === "draft" || state.status === "gone" ? state.alts : [];
  const owned = state.status === "live" || state.status === "draft" || state.status === "gone" ? state.owned : [];
  const currency = state.status === "live" || state.status === "draft" || state.status === "gone" ? state.currency : null;
  const isRuleOffer = offer !== null && offer.kind === "rule";
  const ruleOffer = isRuleOffer ? offer : null;
  const setSel = (0, import_react7.useCallback)(
    (nextSel) => {
      if (!ruleOffer) return;
      const capped = nextSel.length > ruleOffer.max ? [...owned.filter((id) => nextSel.includes(id)), ...nextSel.filter((id) => !owned.includes(id))].slice(
        0,
        ruleOffer.max
      ) : nextSel;
      setSelState(capped);
    },
    [ruleOffer, owned]
  );
  const toggle = (0, import_react7.useCallback)(
    (id) => {
      if (!ruleOffer) return;
      if (owned.includes(id)) return;
      setSelState((prev) => {
        if (prev.includes(id)) return prev.filter((x) => x !== id);
        const own = owned.filter((o) => ruleOffer.eligible.includes(o));
        const atMax = prev.length + own.length >= ruleOffer.max;
        if (atMax) return prev;
        return [...prev, id];
      });
    },
    [ruleOffer, owned]
  );
  const computedQuote = ruleOffer ? quote(ruleOffer, alts, sel, owned, coursesById) : null;
  const computedNext = ruleOffer && computedQuote ? next(ruleOffer, alts, computedQuote, sel, owned, coursesById) : null;
  const presets = ruleOffer?.presets ?? [];
  const derived = (0, import_react7.useMemo)(
    () => derivePresetState({ presets, preset, sel, owned }),
    [presets, preset, sel, owned]
  );
  const setPreset = (0, import_react7.useCallback)((id) => {
    setPresetState(id);
  }, []);
  const takePreset = (0, import_react7.useCallback)(
    (id) => {
      const p = presets.find((candidate) => candidate.id === id);
      if (!p) return;
      setPresetState(p.id);
      setSelState(p.swap ? p.ids.filter((cid) => !owned.includes(cid)) : []);
    },
    [presets, owned]
  );
  const buildOwn = (0, import_react7.useCallback)(() => {
    if (!derived.act) return;
    setPresetState(null);
    if (!derived.mine) setSelState([]);
  }, [derived.act, derived.mine]);
  const undoChanges = (0, import_react7.useCallback)(() => {
    if (!derived.mine) return;
    setSelState(derived.pSel);
  }, [derived.mine, derived.pSel]);
  return {
    status: state.status,
    currency,
    offer,
    courses: coursesById,
    alts,
    owned,
    sel,
    setSel,
    toggle,
    quote: computedQuote,
    next: computedNext,
    loading: state.status === "loading",
    error: state.status === "error" ? state.error : null,
    presets,
    preset,
    setPreset,
    takePreset,
    buildOwn,
    undoChanges
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  CartProvider,
  buildPrerequisitesBody,
  couponsAfterBundleEdit,
  couponsExcludedForEditedBundle,
  derivePresetState,
  fixedQuote,
  next,
  presetOwned,
  presetSelection,
  quote,
  quoteEditedBundle,
  quoteOne,
  quotePreset,
  resolveCheckoutSelection,
  sameSet,
  toComposedBundleCheckoutFragment,
  toStoreBundlesCheckoutFragment,
  useBundleOffer,
  useCart,
  useCartBundlePrice,
  useCartEditedBundlePrice,
  useCartPrerequisites,
  useCartProducts,
  useCartSuggestions
});
