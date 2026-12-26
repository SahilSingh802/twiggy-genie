import { ApiError } from './api-error.js';

export interface RestaurantFilters {
  search?: string;
  city?: string;
  cuisine?: string;
  minRating?: number;
  priceBand?: number;
  page: number;
  pageSize: number;
}

interface RestaurantFilterRow {
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  priceBand: number;
}

export interface MenuFilters {
  vegetarian?: boolean;
  excludeAllergens: string[];
  category?: string;
  maxSpiceLevel?: number;
}

interface MenuFilterRow {
  isVeg: boolean;
  allergens: readonly string[];
  category: string;
  spiceLevel: number;
}

export interface OrderPreviewLine {
  dishId: string;
  dishName: string;
  unitPrice: number;
  quantity: number;
}

export function filterRestaurants<T extends RestaurantFilterRow>(
  rows: readonly T[],
  filters: RestaurantFilters,
): T[] {
  const search = filters.search?.toLocaleLowerCase();
  const city = filters.city?.toLocaleLowerCase();
  const cuisine = filters.cuisine?.toLocaleLowerCase();

  return rows.filter((restaurant) => {
    return (
      (search === undefined ||
        restaurant.name.toLocaleLowerCase().includes(search)) &&
      (city === undefined ||
        restaurant.city.toLocaleLowerCase() === city) &&
      (cuisine === undefined ||
        restaurant.cuisine.toLocaleLowerCase() === cuisine) &&
      (filters.minRating === undefined ||
        restaurant.rating >= filters.minRating) &&
      (filters.priceBand === undefined ||
        restaurant.priceBand === filters.priceBand)
    );
  });
}

export function paginate<T>(
  rows: readonly T[],
  page: number,
  pageSize: number,
): { items: T[]; page: number; pageSize: number; total: number; totalPages: number } {
  const total = rows.length;
  const start = (page - 1) * pageSize;
  return {
    items: rows.slice(start, start + pageSize),
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize),
  };
}

export function filterMenuDishes<T extends MenuFilterRow>(
  rows: readonly T[],
  filters: MenuFilters,
): T[] {
  const category = filters.category?.toLocaleLowerCase();
  const excludedAllergens = new Set(
    filters.excludeAllergens.map((allergen) => allergen.toLocaleLowerCase()),
  );

  return rows.filter((dish) => {
    return (
      (filters.vegetarian === undefined ||
        dish.isVeg === filters.vegetarian) &&
      (category === undefined ||
        dish.category.toLocaleLowerCase() === category) &&
      (filters.maxSpiceLevel === undefined ||
        dish.spiceLevel <= filters.maxSpiceLevel) &&
      !dish.allergens.some((allergen) =>
        excludedAllergens.has(allergen.toLocaleLowerCase()),
      )
    );
  });
}

export function addQuantity(current: number, requested: number): number {
  const next = current + requested;
  if (
    !Number.isSafeInteger(current) ||
    !Number.isSafeInteger(requested) ||
    current < 0 ||
    requested < 1 ||
    next > 2_147_483_647
  ) {
    throw new ApiError(400, 'INVALID_QUANTITY', 'Quantity is outside the supported range.');
  }
  return next;
}

export function assertCartRestaurant(
  cartRestaurantId: string,
  requestedRestaurantId: string,
): void {
  if (cartRestaurantId !== requestedRestaurantId) {
    throw new ApiError(
      409,
      'CART_RESTAURANT_MISMATCH',
      'A cart can contain dishes from only one restaurant.',
    );
  }
}

export function assertCartCanBeOrdered(
  restaurantIsOpen: boolean,
  items: readonly { dishAvailable: boolean }[],
): void {
  if (!restaurantIsOpen) {
    throw new ApiError(409, 'RESTAURANT_CLOSED', 'This restaurant is not accepting orders.');
  }
  if (items.some((item) => !item.dishAvailable)) {
    throw new ApiError(409, 'DISH_UNAVAILABLE', 'One or more cart dishes are unavailable.');
  }
  if (items.length === 0) {
    throw new ApiError(409, 'CART_EMPTY', 'The cart is empty.');
  }
}

export function calculateOrderPreview(
  items: readonly OrderPreviewLine[],
  etaMin: number,
): {
  items: Array<OrderPreviewLine & { lineTotal: number }>;
  subtotal: number;
  charges: { deliveryFee: number; tax: number };
  total: number;
  etaMin: number;
} {
  const previewItems = items.map((item) => ({
    ...item,
    lineTotal: roundCurrency(item.unitPrice * item.quantity),
  }));
  const subtotal = roundCurrency(
    previewItems.reduce((sum, item) => sum + item.lineTotal, 0),
  );
  const charges = { deliveryFee: 0, tax: 0 };

  return {
    items: previewItems,
    subtotal,
    charges,
    total: roundCurrency(subtotal + charges.deliveryFee + charges.tax),
    etaMin,
  };
}

export function assertOrderOwnedByUser(orderUserId: number, userId: number): void {
  if (orderUserId !== userId) {
    throw new ApiError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  }
}

export function assertOrderCanBeCancelled(status: string): void {
  if (status !== 'PLACED') {
    throw new ApiError(
      409,
      'ORDER_NOT_CANCELLABLE',
      'Only orders that are still placed can be cancelled.',
    );
  }
}

function roundCurrency(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}
