import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { db } from '../prisma/db.js';

const datasetDirectory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../data/dataset/twiggy_genie_v1',
);

const restaurantSchema = z.strictObject({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishSchema = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().finite().nonnegative(),
  prep_minutes: z.number().int().nonnegative(),
  rating: z.number().finite().min(0).max(5),
});

type RestaurantRow = z.infer<typeof restaurantSchema>;
type DishRow = z.infer<typeof dishSchema>;

interface Indexed<T> {
  index: number;
  row: T;
}

interface Dataset {
  restaurants: RestaurantRow[];
  dishes: DishRow[];
  restaurantInputCount: number;
  dishInputCount: number;
  errors: string[];
}

interface ImportStats {
  restaurants: number;
  dishes: number;
  skippedRecords: number;
  errors: number;
}

function readJson(fileName: string): unknown {
  return JSON.parse(
    readFileSync(resolve(datasetDirectory, fileName), 'utf8'),
  ) as unknown;
}

function parseRows<T>(
  value: unknown,
  schema: z.ZodType<T>,
  fileName: string,
  errors: string[],
): Indexed<T>[] {
  if (!Array.isArray(value)) {
    errors.push(`${fileName}: expected a JSON array`);
    return [];
  }

  const parsed: Indexed<T>[] = [];
  value.forEach((candidate: unknown, index: number) => {
    const result = schema.safeParse(candidate);
    if (!result.success) {
      const details = result.error.issues
        .map((issue) => `${issue.path.join('.') || 'record'}: ${issue.message}`)
        .join('; ');
      errors.push(`${fileName}[${index + 1}]: ${details}`);
      return;
    }

    parsed.push({ index, row: result.data });
  });
  return parsed;
}

function removeDuplicateIds<T extends { id: string }>(
  entries: Indexed<T>[],
  fileName: string,
  errors: string[],
): Indexed<T>[] {
  const byId = new Map<string, Indexed<T>[]>();
  for (const entry of entries) {
    const matches = byId.get(entry.row.id) ?? [];
    matches.push(entry);
    byId.set(entry.row.id, matches);
  }

  const duplicatedIds = new Set<string>();
  for (const [id, matches] of byId) {
    if (matches.length > 1) {
      duplicatedIds.add(id);
      const recordNumbers = matches.map(({ index }) => index + 1).join(', ');
      errors.push(`${fileName}: duplicate id "${id}" at records ${recordNumbers}`);
    }
  }

  return entries.filter(({ row }) => !duplicatedIds.has(row.id));
}

function validateDataset(
  rawRestaurants: unknown,
  rawDishes: unknown,
): Dataset {
  const errors: string[] = [];
  const restaurantInputCount = Array.isArray(rawRestaurants)
    ? rawRestaurants.length
    : 0;
  const dishInputCount = Array.isArray(rawDishes) ? rawDishes.length : 0;

  const restaurantEntries = removeDuplicateIds(
    parseRows(rawRestaurants, restaurantSchema, 'restaurants.json', errors),
    'restaurants.json',
    errors,
  );
  const dishEntries = removeDuplicateIds(
    parseRows(rawDishes, dishSchema, 'dishes.json', errors),
    'dishes.json',
    errors,
  );

  const restaurantIds = new Set(restaurantEntries.map(({ row }) => row.id));
  const dishes: DishRow[] = [];
  for (const { index, row } of dishEntries) {
    if (!restaurantIds.has(row.restaurant_id)) {
      errors.push(
        `dishes.json[${index + 1}]: restaurant_id "${row.restaurant_id}" does not reference a valid restaurant`,
      );
      continue;
    }
    dishes.push(row);
  }

  return {
    restaurants: restaurantEntries.map(({ row }) => row),
    dishes,
    restaurantInputCount,
    dishInputCount,
    errors,
  };
}

function getSafeErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'Unknown error';
  }

  return `${error.name}: ${error.message}`.replace(
    /(postgres(?:ql)?:\/\/)[^\s/@]+(?::[^\s/@]*)?@/gi,
    '$1[redacted]@',
  );
}

function printStats(label: string, stats: ImportStats): void {
  console.log(label);
  console.log(`Restaurants upserted: ${stats.restaurants}`);
  console.log(`Dishes upserted: ${stats.dishes}`);
  console.log(`Skipped records: ${stats.skippedRecords}`);
  console.log(`Errors: ${stats.errors}`);
}

function printValidationErrors(errors: string[]): void {
  const displayedErrors = errors.slice(0, 30);
  for (const error of displayedErrors) {
    console.error(`- ${error}`);
  }
  if (errors.length > displayedErrors.length) {
    console.error(`... ${errors.length - displayedErrors.length} more error(s)`);
  }
}

async function main(): Promise<void> {
  let inputRecordCount = 0;
  try {
    const args = process.argv.slice(2);
    const unsupportedArgs = args.filter((arg) => arg !== '--dry-run');
    if (unsupportedArgs.length > 0) {
      throw new Error(
        `Unsupported argument(s): ${unsupportedArgs.join(', ')}. Use --dry-run to validate without writing.`,
      );
    }

    const dataset = validateDataset(
      readJson('restaurants.json'),
      readJson('dishes.json'),
    );
    inputRecordCount =
      dataset.restaurantInputCount + dataset.dishInputCount;

    if (dataset.errors.length > 0) {
      printStats('Import stopped during validation; no database writes were made.', {
        restaurants: 0,
        dishes: 0,
        skippedRecords: inputRecordCount,
        errors: dataset.errors.length,
      });
      printValidationErrors(dataset.errors);
      process.exitCode = 1;
      return;
    }

    if (args.includes('--dry-run')) {
      console.log(
        `Validation passed; dry run only. Would upsert ${dataset.restaurantInputCount} restaurant(s) and ${dataset.dishInputCount} dish(es).`,
      );
      printStats('Dry-run statistics:', {
        restaurants: 0,
        dishes: 0,
        skippedRecords: 0,
        errors: 0,
      });
      return;
    }

    const restaurantCuisineById = new Map(
      dataset.restaurants.map(({ id, cuisine }) => [id, cuisine]),
    );

    const imported = await db.transaction(async (tx) => {
      for (const restaurant of dataset.restaurants) {
        const restaurantData = {
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          description: restaurant.description,
          lat: restaurant.lat,
          lng: restaurant.lng,
          rating: restaurant.rating,
          openHours: restaurant.open_hours,
          isOpen: restaurant.is_open,
          priceBand: restaurant.price_band,
        };

        await tx.orm.public.Restaurant.select('id').upsert({
          create: { id: restaurant.id, ...restaurantData },
          update: restaurantData,
        });
      }

      for (const dish of dataset.dishes) {
        const cuisine = restaurantCuisineById.get(dish.restaurant_id);
        if (cuisine === undefined) {
          throw new Error(
            `Validated dish "${dish.id}" has no restaurant "${dish.restaurant_id}".`,
          );
        }

        const dishData = {
          restaurantId: dish.restaurant_id,
          name: dish.name,
          category: cuisine,
          price: dish.price,
          isVeg: dish.veg_type === 'veg',
          allergens: dish.allergens,
          dietaryTags: dish.jain_friendly ? ['jain'] : [],
          vegType: dish.veg_type,
          jainFriendly: dish.jain_friendly,
          spiceLevel: dish.spice_level,
          prepMinutes: dish.prep_minutes,
          rating: dish.rating,
        };

        await tx.orm.public.Dish.select('id').upsert({
          create: {
            id: dish.id,
            ...dishData,
            description: null,
            isAvailable: true,
          },
          update: dishData,
        });
      }

      return {
        restaurants: dataset.restaurants.length,
        dishes: dataset.dishes.length,
      };
    });

    printStats('Dataset import completed.', {
      ...imported,
      skippedRecords: 0,
      errors: 0,
    });
  } catch (error) {
    printStats('Dataset import failed; transaction was not committed.', {
      restaurants: 0,
      dishes: 0,
      skippedRecords: inputRecordCount,
      errors: 1,
    });
    console.error(getSafeErrorMessage(error));
    process.exitCode = 1;
  } finally {
    try {
      await db.close();
    } catch (error) {
      console.error(`Failed to close Prisma client: ${getSafeErrorMessage(error)}`);
      process.exitCode = 1;
    }
  }
}

void main();
