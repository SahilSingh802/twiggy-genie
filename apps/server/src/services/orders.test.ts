import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../domain/api-error.js';
import { placeOrder } from './orders.js';

function isConfirmationError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.code === 'ORDER_CONFIRMATION_REQUIRED'
  );
}

test('placeOrder rejects false or omitted confirmation before opening a transaction', async () => {
  await assert.rejects(
    placeOrder(71, '42 Main Street, Chandigarh', false),
    isConfirmationError,
  );

  await assert.rejects(
    Function.prototype.apply.call(placeOrder, undefined, [
      71,
      '42 Main Street, Chandigarh',
    ]),
    isConfirmationError,
  );
});
