import { randomUUID } from 'node:crypto';
import { ApiError } from '../domain/api-error.js';
import {
  assertCartCanBeOrdered,
  assertOrderCanBeCancelled,
} from '../domain/commerce.js';
import {
  assertDishAllowedForProfile,
  calculateSafeOrderPreview,
  normalizeSafetyProfile,
  type NormalizedSafetyProfile,
} from '../domain/safety.js';
import { db } from '../prisma/db.js';

const ACTIVE = 'ACTIVE';

async function lockUser(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: number,
): Promise<{ diet: string | null; allergens: readonly string[] }> {
  const user = await tx.orm.public.User
    .where({ id: userId })
    .forUpdate()
    .first();
  if (!user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authenticated user no longer exists.');
  }
  return { diet: user.diet, allergens: user.allergens };
}

async function getSafetyProfile(userId: number): Promise<NormalizedSafetyProfile> {
  const user = await db.orm.public.User.where({ id: userId }).first();
  if (!user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authenticated user no longer exists.');
  }
  return normalizeSafetyProfile({
    diet: user.diet,
    allergens: user.allergens,
  });
}

function assertItemsAllowed(
  profile: NormalizedSafetyProfile,
  items: readonly { dish: unknown }[],
): void {
  for (const item of items) {
    assertDishAllowedForProfile(profile, item.dish);
  }
}

async function getOrderableCart(userId: number) {
  const safetyProfile = await getSafetyProfile(userId);
  const carts = await db.orm.public.Cart
    .where({ userId, status: ACTIVE })
    .all();
  if (carts.length > 1) {
    throw new ApiError(
      409,
      'MULTIPLE_ACTIVE_CARTS',
      'This user has multiple active carts; contact support.',
    );
  }
  const cart = carts[0];
  if (!cart) {
    throw new ApiError(409, 'CART_EMPTY', 'The cart is empty.');
  }

  const populatedCart = await db.orm.public.Cart
    .where({ id: cart.id })
    .include('restaurant')
    .include('items', (items) => items.include('dish'))
    .first();
  if (!populatedCart) {
    throw new ApiError(404, 'CART_NOT_FOUND', 'Active cart not found.');
  }
  assertCartCanBeOrdered(
    populatedCart.restaurant.isOpen,
    populatedCart.items.map((item) => ({ dishAvailable: item.dish.isAvailable })),
  );
  assertItemsAllowed(safetyProfile, populatedCart.items);
  return populatedCart;
}

function createPreview(cart: Awaited<ReturnType<typeof getOrderableCart>>) {
  return calculateSafeOrderPreview(
    cart.items.map((item) => ({
      dishId: item.dish.id,
      dishName: item.dish.name,
      unitPrice: item.dish.price,
      quantity: item.quantity,
    })),
    cart.restaurant.deliveryEtaMin,
  );
}

export async function previewOrder(userId: number) {
  const cart = await getOrderableCart(userId);
  const preview = createPreview(cart);
  return {
    restaurantId: cart.restaurantId,
    restaurantName: cart.restaurant.name,
    ...preview,
  };
}

export async function placeOrder(
  userId: number,
  deliveryAddress: string,
  confirm: boolean,
) {
  if (confirm !== true) {
    throw new ApiError(
      400,
      'ORDER_CONFIRMATION_REQUIRED',
      'Explicit confirmation is required before placing an order.',
    );
  }

  const orderId = await db.transaction(async (tx) => {
    const safetyProfile = normalizeSafetyProfile(await lockUser(tx, userId));

    const carts = await tx.orm.public.Cart
      .where({ userId, status: ACTIVE })
      .orderBy((candidate) => candidate.createdAt.desc())
      .all();
    if (carts.length > 1) {
      throw new ApiError(
        409,
        'MULTIPLE_ACTIVE_CARTS',
        'This user has multiple active carts; contact support.',
      );
    }
    const activeCart = carts[0];
    if (!activeCart) {
      throw new ApiError(409, 'CART_EMPTY', 'The cart is empty.');
    }
    const cart = await tx.orm.public.Cart
      .where({ id: activeCart.id })
      .include('restaurant')
      .include('items', (items) => items.include('dish'))
      .first();
    if (!cart) {
      throw new ApiError(409, 'CART_EMPTY', 'The cart is empty.');
    }

    assertCartCanBeOrdered(
      cart.restaurant.isOpen,
      cart.items.map((item) => ({ dishAvailable: item.dish.isAvailable })),
    );
    assertItemsAllowed(safetyProfile, cart.items);
    const preview = calculateSafeOrderPreview(
      cart.items.map((item) => ({
        dishId: item.dish.id,
        dishName: item.dish.name,
        unitPrice: item.dish.price,
        quantity: item.quantity,
      })),
      cart.restaurant.deliveryEtaMin,
    );

    const order = await tx.orm.public.Order.create({
      userId,
      restaurantId: cart.restaurantId,
      status: 'PLACED',
      totalAmount: preview.total,
      deliveryAddress,
      etaMin: preview.etaMin,
      confirmationId: randomUUID(),
    });

    for (const item of preview.items) {
      await tx.orm.public.OrderItem.create({
        orderId: order.id,
        dishId: item.dishId,
        dishName: item.dishName,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
      });
    }

    await tx.orm.public.Cart
      .where({ id: cart.id })
      .updateFirst({ status: 'ORDERED' });
    return order.id;
  });

  return getOrder(userId, orderId);
}

export async function getOrder(userId: number, orderId: number) {
  const order = await db.orm.public.Order
    .where({ id: orderId, userId })
    .include('restaurant')
    .include('items')
    .first();
  if (!order) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  }
  return order;
}

export async function cancelOrder(userId: number, orderId: number) {
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const order = await tx.orm.public.Order
      .where({ id: orderId, userId })
      .first();
    if (!order) {
      throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }
    assertOrderCanBeCancelled(order.status);
    await tx.orm.public.Order
      .where({ id: orderId, userId })
      .updateFirst({ status: 'CANCELLED' });
  });

  return getOrder(userId, orderId);
}
