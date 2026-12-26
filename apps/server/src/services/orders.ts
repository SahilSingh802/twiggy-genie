import { randomUUID } from 'node:crypto';
import { ApiError } from '../domain/api-error.js';
import {
  assertCartCanBeOrdered,
  assertOrderCanBeCancelled,
  calculateOrderPreview,
} from '../domain/commerce.js';
import { db } from '../prisma/db.js';

const ACTIVE = 'ACTIVE';

async function lockUser(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  userId: number,
): Promise<void> {
  const user = await tx.orm.public.User
    .where({ id: userId })
    .forUpdate()
    .select('id')
    .first();
  if (!user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Authenticated user no longer exists.');
  }
}

async function getOrderableCart(userId: number) {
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
  return populatedCart;
}

function createPreview(cart: Awaited<ReturnType<typeof getOrderableCart>>) {
  return calculateOrderPreview(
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
  return {
    restaurantId: cart.restaurantId,
    restaurantName: cart.restaurant.name,
    ...createPreview(cart),
  };
}

export async function placeOrder(userId: number, deliveryAddress: string) {
  const orderId = await db.transaction(async (tx) => {
    await lockUser(tx, userId);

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
    const preview = calculateOrderPreview(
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
