import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../domain/api-error.js';
import { calculateSafeOrderPreview } from '../domain/safety.js';

test('cart additions and quantity increases use the full subtotal including quantities', () => {
  const withinLimit = calculateSafeOrderPreview(
    [
      { dishId: 'D0001', dishName: 'Dish one', unitPrice: 600, quantity: 2 },
      { dishId: 'D0002', dishName: 'Dish two', unitPrice: 400, quantity: 2 },
    ],
    20,
  );
  assert.equal(withinLimit.subtotal, 2_000);

  assert.throws(
    () =>
      calculateSafeOrderPreview(
        [
          { dishId: 'D0001', dishName: 'Dish one', unitPrice: 600, quantity: 2 },
          { dishId: 'D0002', dishName: 'Dish two', unitPrice: 400, quantity: 3 },
        ],
        20,
      ),
    (error: unknown) =>
      error instanceof ApiError &&
      error.code === 'ORDER_SUBTOTAL_LIMIT_EXCEEDED',
  );
});
