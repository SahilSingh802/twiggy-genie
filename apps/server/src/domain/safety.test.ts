import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from './api-error.js';
import {
  assertDishAllowedForProfile,
  calculateSafeOrderPreview,
  normalizeSafetyProfile,
} from './safety.js';

function dish(overrides: Record<string, unknown> = {}) {
  return {
    allergens: [],
    vegType: 'veg',
    isVeg: true,
    jainFriendly: false,
    ...overrides,
  };
}

function apiErrorCode(code: string) {
  return (error: unknown) =>
    error instanceof ApiError && error.code === code;
}

test('allergen matching uses normalized dataset tokens, not substrings', () => {
  const peanutProfile = normalizeSafetyProfile({
    diet: null,
    allergens: ['  PEANUTS '],
  });
  assert.throws(
    () => assertDishAllowedForProfile(peanutProfile, dish({ allergens: ['peanut'] })),
    apiErrorCode('ALLERGEN_RESTRICTED'),
  );

  const nutProfile = normalizeSafetyProfile({ diet: null, allergens: ['nut'] });
  assert.ok(nutProfile.allergens.has('peanut'));
  assert.ok(nutProfile.allergens.has('tree_nut'));
  assert.equal(nutProfile.allergens.has('coconut'), false);
  assert.throws(
    () =>
      normalizeSafetyProfile({
        diet: null,
        allergens: ['coconut'],
      }),
    apiErrorCode('SAFETY_PROFILE_UNAVAILABLE'),
  );

  const treeNutProfile = normalizeSafetyProfile({
    diet: null,
    allergens: ['tree nuts'],
  });
  assert.throws(
    () =>
      assertDishAllowedForProfile(
        treeNutProfile,
        dish({ allergens: ['tree_nut'] }),
      ),
    apiErrorCode('ALLERGEN_RESTRICTED'),
  );
});

test('vegetarian and Jain restrictions use the dataset-supported fields', () => {
  const vegetarian = normalizeSafetyProfile({
    diet: ' Veg ',
    allergens: [],
  });
  assert.equal(vegetarian.diet, 'veg');
  assert.doesNotThrow(() =>
    assertDishAllowedForProfile(vegetarian, dish({ jainFriendly: true })),
  );
  assert.throws(
    () =>
      assertDishAllowedForProfile(
        vegetarian,
        dish({ vegType: 'egg', isVeg: false }),
      ),
    apiErrorCode('DIETARY_RESTRICTION'),
  );
  assert.throws(
    () =>
      assertDishAllowedForProfile(
        vegetarian,
        dish({ vegType: 'nonveg', isVeg: false }),
      ),
    apiErrorCode('DIETARY_RESTRICTION'),
  );

  const jain = normalizeSafetyProfile({ diet: 'jain', allergens: [] });
  assert.doesNotThrow(() =>
    assertDishAllowedForProfile(jain, dish({ jainFriendly: true })),
  );
  assert.throws(
    () => assertDishAllowedForProfile(jain, dish()),
    apiErrorCode('DIETARY_RESTRICTION'),
  );

  const nonvegetarian = normalizeSafetyProfile({
    diet: 'nonveg',
    allergens: [],
  });
  assert.doesNotThrow(() =>
    assertDishAllowedForProfile(
      nonvegetarian,
      dish({ vegType: 'nonveg', isVeg: false }),
    ),
  );
  assert.doesNotThrow(() =>
    assertDishAllowedForProfile(
      nonvegetarian,
      dish({ vegType: 'egg', isVeg: false }),
    ),
  );
  assert.throws(
    () => assertDishAllowedForProfile(nonvegetarian, dish()),
    apiErrorCode('DIETARY_RESTRICTION'),
  );

  const existingProfileSpelling = normalizeSafetyProfile({
    diet: 'vegetarian',
    allergens: [],
  });
  assert.equal(existingProfileSpelling.diet, 'veg');

  assert.throws(
    () => normalizeSafetyProfile({ diet: 'vegan', allergens: [] }),
    apiErrorCode('UNSUPPORTED_DIETARY_PREFERENCE'),
  );
});

test('missing profiles and incomplete dish-safety metadata fail closed', () => {
  assert.throws(
    () => normalizeSafetyProfile(undefined),
    apiErrorCode('SAFETY_PROFILE_UNAVAILABLE'),
  );
  assert.throws(
    () =>
      normalizeSafetyProfile({
        diet: null,
        allergens: undefined,
      }),
    apiErrorCode('SAFETY_PROFILE_UNAVAILABLE'),
  );
  assert.throws(
    () =>
      assertDishAllowedForProfile(
        normalizeSafetyProfile({ diet: null, allergens: [] }),
        dish({ allergens: undefined }),
      ),
    apiErrorCode('DISH_SAFETY_DATA_UNAVAILABLE'),
  );
});

test('safe previews include all item quantities and allow exactly INR 2,000', () => {
  const atLimit = calculateSafeOrderPreview(
    [
      { dishId: 'D0001', dishName: 'Dish one', unitPrice: 500, quantity: 2 },
      { dishId: 'D0002', dishName: 'Dish two', unitPrice: 250, quantity: 4 },
    ],
    20,
  );
  assert.equal(atLimit.subtotal, 2_000);

  assert.throws(
    () =>
      calculateSafeOrderPreview(
        [
          { dishId: 'D0001', dishName: 'Dish one', unitPrice: 500, quantity: 2 },
          { dishId: 'D0002', dishName: 'Dish two', unitPrice: 250, quantity: 4 },
          { dishId: 'D0003', dishName: 'Dish three', unitPrice: 0.01, quantity: 1 },
        ],
        20,
      ),
    apiErrorCode('ORDER_SUBTOTAL_LIMIT_EXCEEDED'),
  );
});
