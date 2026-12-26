import { ApiError } from '../domain/api-error.js';
import {
  filterMenuDishes,
  filterRestaurants,
  paginate,
  type MenuFilters,
  type RestaurantFilters,
} from '../domain/commerce.js';
import { db } from '../prisma/db.js';

export async function listRestaurants(filters: RestaurantFilters) {
  const restaurants = await db.orm.public.Restaurant
    .orderBy([
      (restaurant) => restaurant.name.asc(),
      (restaurant) => restaurant.id.asc(),
    ])
    .all();
  return paginate(filterRestaurants(restaurants, filters), filters.page, filters.pageSize);
}

export async function getRestaurant(id: string) {
  const restaurant = await db.orm.public.Restaurant.where({ id }).first();
  if (!restaurant) {
    throw new ApiError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found.');
  }
  return restaurant;
}

export async function getRestaurantMenu(id: string, filters: MenuFilters) {
  const restaurant = await getRestaurant(id);
  const dishes = await db.orm.public.Dish
    .where({ restaurantId: id, isAvailable: true })
    .orderBy([
      (dish) => dish.category.asc(),
      (dish) => dish.name.asc(),
      (dish) => dish.id.asc(),
    ])
    .all();

  return { restaurant, dishes: filterMenuDishes(dishes, filters) };
}
