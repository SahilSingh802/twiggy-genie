import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from './api-error.js';
import {
  addQuantity,
  assertCartCanBeOrdered,
  assertCartRestaurant,
  assertOrderCanBeCancelled,
  assertOrderOwnedByUser,
  calculateOrderPreview,
  filterMenuDishes,
  filterRestaurants,
  paginate,
} from './commerce.js';
import { confirmationSchema } from '../validation/orders.js';

test('restaurant search, filters, and pagination are combined', () => {
  const restaurants = [
    {
      id: 'R001',
      name: 'Chaat Hub',
      city: 'Bengaluru',
      cuisine: 'Indian',
      rating: 4.6,
      priceBand: 2,
    },
    {
      id: 'R002',
      name: 'Chaat Corner',
      city: 'Bengaluru',
      cuisine: 'Indian',
      rating: 4.2,
      priceBand: 2,
    },
    {
      id: 'R003',
      name: 'Pasta Place',
      city: 'Mumbai',
      cuisine: 'Italian',
      rating: 4.9,
      priceBand: 3,
    },
  ];

  const filtered = filterRestaurants(restaurants, {
    search: 'chaat',
    city: 'bengaluru',
    cuisine: 'indian',
    minRating: 4.3,
    priceBand: 2,
    page: 1,
    pageSize: 1,
  });

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0]?.id, 'R001');
  assert.deepEqual(paginate(filtered, 1, 1), {
    items: [filtered[0]],
    page: 1,
    pageSize: 1,
    total: 1,
    totalPages: 1,
  });
});

test('menu filtering excludes vegetarian mismatches, allergens, categories, and spice levels', () => {
  const dishes = [
    {
      id: 'D0001',
      isVeg: true,
      allergens: ['gluten'],
      category: 'South Indian',
      spiceLevel: 2,
    },
    {
      id: 'D0002',
      isVeg: true,
      allergens: ['peanut'],
      category: 'South Indian',
      spiceLevel: 1,
    },
    {
      id: 'D0003',
      isVeg: false,
      allergens: [],
      category: 'North Indian',
      spiceLevel: 4,
    },
  ];

  const visible = filterMenuDishes(dishes, {
    vegetarian: true,
    excludeAllergens: ['PEANUT'],
    category: 'south indian',
    maxSpiceLevel: 2,
  });

  assert.deepEqual(visible.map(({ id }) => id), ['D0001']);
  assert.deepEqual(
    filterMenuDishes(dishes, {
      vegetarian: false,
      excludeAllergens: [],
    }).map(({ id }) => id),
    ['D0003'],
  );
});

test('cart quantity increments and prevents mixing restaurant IDs', () => {
  assert.equal(addQuantity(2, 3), 5);
  assert.throws(
    () => assertCartRestaurant('R001', 'R002'),
    (error: unknown) =>
      error instanceof ApiError && error.code === 'CART_RESTAURANT_MISMATCH',
  );
});

test('cart cannot be ordered when empty, closed, or containing unavailable dishes', () => {
  assert.throws(
    () => assertCartCanBeOrdered(true, []),
    (error: unknown) => error instanceof ApiError && error.code === 'CART_EMPTY',
  );
  assert.throws(
    () => assertCartCanBeOrdered(false, [{ dishAvailable: true }]),
    (error: unknown) =>
      error instanceof ApiError && error.code === 'RESTAURANT_CLOSED',
  );
  assert.throws(
    () => assertCartCanBeOrdered(true, [{ dishAvailable: false }]),
    (error: unknown) =>
      error instanceof ApiError && error.code === 'DISH_UNAVAILABLE',
  );
});

test('order preview calculates line totals, subtotal, zero configured charges, and ETA', () => {
  assert.deepEqual(
    calculateOrderPreview(
      [
        { dishId: 'D0001', dishName: 'Dosa', unitPrice: 120, quantity: 2 },
        { dishId: 'D0002', dishName: 'Idli', unitPrice: 45.5, quantity: 1 },
      ],
      30,
    ),
    {
      items: [
        {
          dishId: 'D0001',
          dishName: 'Dosa',
          unitPrice: 120,
          quantity: 2,
          lineTotal: 240,
        },
        {
          dishId: 'D0002',
          dishName: 'Idli',
          unitPrice: 45.5,
          quantity: 1,
          lineTotal: 45.5,
        },
      ],
      subtotal: 285.5,
      charges: { deliveryFee: 0, tax: 0 },
      total: 285.5,
      etaMin: 30,
    },
  );
});

test('order placement requires explicit confirmation and a delivery address', () => {
  assert.deepEqual(
    confirmationSchema.parse({ confirm: true, deliveryAddress: '42 Main Street' }),
    { confirm: true, deliveryAddress: '42 Main Street' },
  );
  assert.throws(() =>
    confirmationSchema.parse({ confirm: false, deliveryAddress: '42 Main Street' }),
  );
});

test('order ownership hides other users’ orders and cancellation is limited to PLACED', () => {
  assert.throws(
    () => assertOrderOwnedByUser(7, 8),
    (error: unknown) => error instanceof ApiError && error.status === 404,
  );
  assert.doesNotThrow(() => assertOrderCanBeCancelled('PLACED'));
  assert.throws(
    () => assertOrderCanBeCancelled('PREPARING'),
    (error: unknown) =>
      error instanceof ApiError && error.code === 'ORDER_NOT_CANCELLABLE',
  );
});
