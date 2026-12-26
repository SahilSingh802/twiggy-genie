import { ApiError } from '../domain/api-error.js';
import {
  addQuantity,
  assertCartRestaurant,
  calculateOrderPreview,
} from '../domain/commerce.js';
import {
  assertDishAllowedForProfile,
  calculateSafeOrderPreview,
  normalizeSafetyProfile,
  type NormalizedSafetyProfile,
} from '../domain/safety.js';
import { db } from '../prisma/db.js';

const ACTIVE = 'ACTIVE';

async function getSingleActiveCartId(userId: number): Promise<number | null> {
  const carts = await db.orm.public.Cart
    .where({ userId, status: ACTIVE })
    .orderBy((cart) => cart.createdAt.desc())
    .all();

  if (carts.length > 1) {
    throw new ApiError(
      409,
      'MULTIPLE_ACTIVE_CARTS',
      'This user has multiple active carts; contact support.',
    );
  }
  return carts[0]?.id ?? null;
}

async function getCartWithRelations(cartId: number) {
  return db.orm.public.Cart
    .where({ id: cartId })
    .include('restaurant')
    .include('items', (items) => items.include('dish'))
    .first();
}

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

function assertItemsAllowed(
  profile: NormalizedSafetyProfile,
  items: readonly { dish: unknown }[],
): void {
  for (const item of items) {
    assertDishAllowedForProfile(profile, item.dish);
  }
}

export async function getCart(userId: number) {
  const cartId = await getSingleActiveCartId(userId);
  if (cartId === null) {
    return {
      cartId: null,
      restaurantId: null,
      restaurant: null,
      items: [],
      subtotal: 0,
      total: 0,
    };
  }

  const cart = await getCartWithRelations(cartId);
  if (!cart) {
    throw new ApiError(404, 'CART_NOT_FOUND', 'Active cart not found.');
  }

  const pricing = calculateOrderPreview(
    cart.items.map((item) => ({
      dishId: item.dish.id,
      dishName: item.dish.name,
      unitPrice: item.dish.price,
      quantity: item.quantity,
    })),
    cart.restaurant.deliveryEtaMin,
  );

  return {
    cartId: cart.id,
    restaurantId: cart.restaurantId,
    restaurant: cart.restaurant,
    items: cart.items.map((item, index) => ({
      id: item.id,
      dishId: item.dishId,
      quantity: item.quantity,
      dish: item.dish,
      lineTotal: pricing.items[index]?.lineTotal ?? 0,
    })),
    subtotal: pricing.subtotal,
    total: pricing.total,
  };
}

export async function addCartItem(
  userId: number,
  restaurantId: string,
  dishId: string,
  quantity: number,
) {
  await db.transaction(async (tx) => {
    const safetyProfile = normalizeSafetyProfile(await lockUser(tx, userId));

    const restaurant = await tx.orm.public.Restaurant.where({ id: restaurantId }).first();
    if (!restaurant) {
      throw new ApiError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found.');
    }
    const dish = await tx.orm.public.Dish.where({ id: dishId }).first();
    if (!dish) {
      throw new ApiError(404, 'DISH_NOT_FOUND', 'Dish not found.');
    }
    if (dish.restaurantId !== restaurant.id) {
      throw new ApiError(
        400,
        'DISH_RESTAURANT_MISMATCH',
        'The dish does not belong to the requested restaurant.',
      );
    }
    if (!restaurant.isOpen) {
      throw new ApiError(409, 'RESTAURANT_CLOSED', 'This restaurant is not accepting orders.');
    }
    if (!dish.isAvailable) {
      throw new ApiError(409, 'DISH_UNAVAILABLE', 'This dish is not available.');
    }

    const cartIds = await tx.orm.public.Cart
      .where({ userId, status: ACTIVE })
      .orderBy((cart) => cart.createdAt.desc())
      .all();
    if (cartIds.length > 1) {
      throw new ApiError(
        409,
        'MULTIPLE_ACTIVE_CARTS',
        'This user has multiple active carts; contact support.',
      );
    }

    const activeCart = cartIds[0];
    if (activeCart) {
      assertCartRestaurant(activeCart.restaurantId, restaurant.id);
    }

    const populatedCart = activeCart
      ? await tx.orm.public.Cart
          .where({ id: activeCart.id })
          .include('restaurant')
          .include('items', (items) => items.include('dish'))
          .first()
      : null;
    if (activeCart && !populatedCart) {
      throw new ApiError(404, 'CART_NOT_FOUND', 'Active cart not found.');
    }
    const cartItems = populatedCart?.items ?? [];
    assertItemsAllowed(safetyProfile, cartItems);
    assertDishAllowedForProfile(safetyProfile, dish);

    const existingItem = cartItems.find((item) => item.dishId === dish.id);
    const next = addQuantity(existingItem?.quantity ?? 0, quantity);

    const previewItems = cartItems.map((item) => ({
      dishId: item.dish.id,
      dishName: item.dish.name,
      unitPrice: item.dish.price,
      quantity: item.id === existingItem?.id ? next : item.quantity,
    }));
    if (!existingItem) {
      previewItems.push({
        dishId: dish.id,
        dishName: dish.name,
        unitPrice: dish.price,
        quantity: next,
      });
    }
    calculateSafeOrderPreview(previewItems, restaurant.deliveryEtaMin);

    let cartId = activeCart?.id;
    if (cartId === undefined) {
      const cart = await tx.orm.public.Cart.create({
        userId,
        restaurantId: restaurant.id,
        status: ACTIVE,
      });
      cartId = cart.id;
    }

    if (existingItem) {
      await tx.orm.public.CartItem
        .where({ id: existingItem.id })
        .updateFirst({ quantity: next });
    } else {
      await tx.orm.public.CartItem.create({
        cartId,
        dishId: dish.id,
        quantity: next,
      });
    }
  });

  return getCart(userId);
}

export async function updateCartItem(
  userId: number,
  itemId: number,
  quantity: number,
) {
  await db.transaction(async (tx) => {
    const safetyProfile = normalizeSafetyProfile(await lockUser(tx, userId));
    const item = await tx.orm.public.CartItem.where({ id: itemId }).first();
    if (!item) {
      throw new ApiError(404, 'CART_ITEM_NOT_FOUND', 'Cart item not found.');
    }
    const cart = await tx.orm.public.Cart
      .where({ id: item.cartId, userId, status: ACTIVE })
      .include('restaurant')
      .include('items', (items) => items.include('dish'))
      .first();
    if (!cart) {
      throw new ApiError(404, 'CART_ITEM_NOT_FOUND', 'Cart item not found.');
    }

    const cartItem = cart.items.find((candidate) => candidate.id === item.id);
    if (!cartItem) {
      throw new ApiError(404, 'CART_ITEM_NOT_FOUND', 'Cart item not found.');
    }
    assertItemsAllowed(safetyProfile, cart.items);
    const next = addQuantity(0, quantity);
    const previewItems = cart.items.map((candidate) => ({
      dishId: candidate.dish.id,
      dishName: candidate.dish.name,
      unitPrice: candidate.dish.price,
      quantity: candidate.id === cartItem.id ? next : candidate.quantity,
    }));
    calculateSafeOrderPreview(
      previewItems,
      cart.restaurant.deliveryEtaMin,
    );

    await tx.orm.public.CartItem
      .where({ id: item.id })
      .updateFirst({ quantity: next });
  });

  return getCart(userId);
}

export async function removeCartItem(userId: number, itemId: number) {
  await db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const item = await tx.orm.public.CartItem.where({ id: itemId }).first();
    if (!item) {
      throw new ApiError(404, 'CART_ITEM_NOT_FOUND', 'Cart item not found.');
    }
    const cart = await tx.orm.public.Cart
      .where({ id: item.cartId, userId, status: ACTIVE })
      .first();
    if (!cart) {
      throw new ApiError(404, 'CART_ITEM_NOT_FOUND', 'Cart item not found.');
    }

    await tx.orm.public.CartItem
      .where({ id: item.id })
      .deleteFirst();
  });

  return getCart(userId);
}
