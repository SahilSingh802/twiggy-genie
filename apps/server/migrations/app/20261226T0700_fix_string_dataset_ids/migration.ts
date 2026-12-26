#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/c60a4c99e9e7d2ef820ef7e229f45e4b2100eb87998cd5595c9a6c95a8fba221/contract';
import startContract from '../../snapshots/c60a4c99e9e7d2ef820ef7e229f45e4b2100eb87998cd5595c9a6c95a8fba221/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/dde8a06176b8465e76e952845971b1b1167cfe44558d9c4d006c71044b3a011d/contract';
import endContract from '../../snapshots/dde8a06176b8465e76e952845971b1b1167cfe44558d9c4d006c71044b3a011d/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      // Remove existing foreign keys
      this.dropConstraint({
        schema: 'public',
        table: 'Cart',
        constraint: 'Cart_restaurantId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'CartItem',
        constraint: 'CartItem_dishId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'Dish',
        constraint: 'Dish_restaurantId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'Order',
        constraint: 'Order_restaurantId_fkey',
        kind: 'foreignKey',
      }),
      this.dropConstraint({
        schema: 'public',
        table: 'OrderItem',
        constraint: 'OrderItem_dishId_fkey',
        kind: 'foreignKey',
      }),

      // Remove old ID defaults
      this.dropDefault({ schema: 'public', table: 'Dish', column: 'id' }),
      this.dropDefault({ schema: 'public', table: 'Restaurant', column: 'id' }),

      // Convert IDs and related foreign-key columns to text
      this.alterColumnType({
        schema: 'public', table: 'Restaurant',
        column: 'id', type: 'text', operationClass: 'widening',
      }),
      this.alterColumnType({
        schema: 'public', table: 'Dish',
        column: 'id', type: 'text', operationClass: 'widening',
      }),
      this.alterColumnType({
        schema: 'public', table: 'Dish',
        column: 'restaurantId', type: 'text', operationClass: 'widening',
      }),
      this.alterColumnType({
        schema: 'public', table: 'Cart',
        column: 'restaurantId', type: 'text', operationClass: 'widening',
      }),
      this.alterColumnType({
        schema: 'public', table: 'CartItem',
        column: 'dishId', type: 'text', operationClass: 'widening',
      }),
      this.alterColumnType({
        schema: 'public', table: 'Order',
        column: 'restaurantId', type: 'text', operationClass: 'widening',
      }),
      this.alterColumnType({
        schema: 'public', table: 'OrderItem',
        column: 'dishId', type: 'text', operationClass: 'widening',
      }),

      // Recreate foreign keys
      this.addForeignKey({
        schema: 'public',
        table: 'Cart',
        foreignKey: {
          name: 'Cart_restaurantId_fkey',
          columns: ['restaurantId'],
          references: { schema: 'public', table: 'Restaurant', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'CartItem',
        foreignKey: {
          name: 'CartItem_dishId_fkey',
          columns: ['dishId'],
          references: { schema: 'public', table: 'Dish', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Dish',
        foreignKey: {
          name: 'Dish_restaurantId_fkey',
          columns: ['restaurantId'],
          references: { schema: 'public', table: 'Restaurant', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Order',
        foreignKey: {
          name: 'Order_restaurantId_fkey',
          columns: ['restaurantId'],
          references: { schema: 'public', table: 'Restaurant', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'OrderItem',
        foreignKey: {
          name: 'OrderItem_dishId_fkey',
          columns: ['dishId'],
          references: { schema: 'public', table: 'Dish', columns: ['id'] },
          onDelete: 'restrict',
          onUpdate: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
