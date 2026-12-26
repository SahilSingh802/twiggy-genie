import { ApiError } from './api-error.js';
import {
  calculateOrderPreview,
  type OrderPreviewLine,
} from './commerce.js';

export const MAX_ORDER_SUBTOTAL = 2_000;

export interface NormalizedSafetyProfile {
  diet: 'veg' | 'jain' | 'nonveg' | null;
  allergens: ReadonlySet<string>;
}

const datasetAllergens = new Set([
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
]);

function profileError(code: string, message: string): never {
  throw new ApiError(409, code, message);
}

function normalizeAllergen(value: unknown, source: 'profile' | 'dish'): string[] {
  const errorCode =
    source === 'profile'
      ? 'SAFETY_PROFILE_UNAVAILABLE'
      : 'DISH_SAFETY_DATA_UNAVAILABLE';
  const message =
    source === 'profile'
      ? 'An allergen in your profile cannot be matched safely; update your profile before ordering.'
      : 'Dish allergen information cannot be matched safely; this dish cannot be ordered.';

  if (typeof value !== 'string' || value.trim().length === 0) {
    return profileError(errorCode, message);
  }

  const normalized = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (normalized === 'nut' || normalized === 'nuts') {
    return ['peanut', 'tree_nut'];
  }
  if (normalized === 'peanuts') {
    return ['peanut'];
  }
  if (normalized === 'tree_nuts') {
    return ['tree_nut'];
  }
  if (datasetAllergens.has(normalized)) {
    return [normalized];
  }

  return profileError(errorCode, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeSafetyProfile(value: unknown): NormalizedSafetyProfile {
  if (
    !isRecord(value) ||
    !('diet' in value) ||
    !('allergens' in value) ||
    !Array.isArray(value['allergens'])
  ) {
    return profileError(
      'SAFETY_PROFILE_UNAVAILABLE',
      'Your food-safety profile is unavailable; update it before ordering.',
    );
  }

  let diet: NormalizedSafetyProfile['diet'];
  if (value['diet'] === null) {
    diet = null;
  } else if (typeof value['diet'] === 'string') {
    const normalizedDiet = value['diet'].trim().toLowerCase();
    if (normalizedDiet === 'veg' || normalizedDiet === 'vegetarian') {
      diet = 'veg';
    } else if (normalizedDiet === 'jain' || normalizedDiet === 'nonveg') {
      diet = normalizedDiet;
    } else {
      return profileError(
        'UNSUPPORTED_DIETARY_PREFERENCE',
        'Your dietary preference cannot be verified against available dish data; update your profile before ordering.',
      );
    }
  } else {
    return profileError(
      'SAFETY_PROFILE_UNAVAILABLE',
      'Your food-safety profile is unavailable; update it before ordering.',
    );
  }

  const allergens = new Set<string>();
  for (const allergen of value['allergens']) {
    for (const normalized of normalizeAllergen(allergen, 'profile')) {
      allergens.add(normalized);
    }
  }

  return { diet, allergens };
}

interface DishSafetyData {
  allergens: readonly string[];
  vegType: 'veg' | 'egg' | 'nonveg';
  isVeg: boolean;
  jainFriendly: boolean;
}

function readDishSafetyData(value: unknown): DishSafetyData {
  if (
    !isRecord(value) ||
    !Array.isArray(value['allergens']) ||
    !value['allergens'].every((allergen) => typeof allergen === 'string') ||
    (value['vegType'] !== 'veg' &&
      value['vegType'] !== 'egg' &&
      value['vegType'] !== 'nonveg') ||
    typeof value['isVeg'] !== 'boolean' ||
    typeof value['jainFriendly'] !== 'boolean'
  ) {
    return profileError(
      'DISH_SAFETY_DATA_UNAVAILABLE',
      'Dish safety information is unavailable; this dish cannot be ordered.',
    );
  }

  if (
    value['isVeg'] !== (value['vegType'] === 'veg') ||
    (value['jainFriendly'] && value['vegType'] !== 'veg')
  ) {
    return profileError(
      'DISH_SAFETY_DATA_UNAVAILABLE',
      'Dish safety information is inconsistent; this dish cannot be ordered.',
    );
  }

  return {
    allergens: value['allergens'],
    vegType: value['vegType'],
    isVeg: value['isVeg'],
    jainFriendly: value['jainFriendly'],
  };
}

export function assertDishAllowedForProfile(
  profile: NormalizedSafetyProfile,
  value: unknown,
): void {
  const dish = readDishSafetyData(value);
  const dishAllergens = new Set<string>();

  for (const allergen of dish.allergens) {
    for (const normalized of normalizeAllergen(allergen, 'dish')) {
      dishAllergens.add(normalized);
    }
  }

  if ([...profile.allergens].some((allergen) => dishAllergens.has(allergen))) {
    throw new ApiError(
      409,
      'ALLERGEN_RESTRICTED',
      'This dish contains an allergen declared in your profile.',
    );
  }

  if (
    (profile.diet === 'veg' && (!dish.isVeg || dish.vegType !== 'veg')) ||
    (profile.diet === 'jain' &&
      (!dish.isVeg || dish.vegType !== 'veg' || !dish.jainFriendly)) ||
    (profile.diet === 'nonveg' && dish.isVeg)
  ) {
    throw new ApiError(
      409,
      'DIETARY_RESTRICTION',
      'This dish does not meet the dietary preference in your profile.',
    );
  }
}

export function assertOrderSubtotalWithinLimit(subtotal: number): void {
  if (!Number.isFinite(subtotal) || subtotal < 0) {
    throw new ApiError(
      409,
      'ORDER_SUBTOTAL_UNVERIFIABLE',
      'The order subtotal cannot be verified; the order is blocked.',
    );
  }
  if (subtotal > MAX_ORDER_SUBTOTAL) {
    throw new ApiError(
      409,
      'ORDER_SUBTOTAL_LIMIT_EXCEEDED',
      'The order subtotal cannot exceed INR 2,000.',
    );
  }
}

export function calculateSafeOrderPreview(
  items: readonly OrderPreviewLine[],
  etaMin: number,
) {
  const preview = calculateOrderPreview(items, etaMin);
  assertOrderSubtotalWithinLimit(preview.subtotal);
  return preview;
}
