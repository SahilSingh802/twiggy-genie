#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/eca9b0cf33875bfb37371dd489ae21463c208f5e0f5aa75f5f28dd0d7cc2373b/contract';
import endContract from '../../snapshots/eca9b0cf33875bfb37371dd489ae21463c208f5e0f5aa75f5f28dd0d7cc2373b/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f1bf77e488109dedc351940d21f09ff80323480b0de33a0d4eaf08418f802b9c/contract';
import startContract from '../../snapshots/f1bf77e488109dedc351940d21f09ff80323480b0de33a0d4eaf08418f802b9c/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Restaurant',
        column: col('description', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.dropNotNull({ schema: 'public', table: 'Restaurant', column: 'address' }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Dish',
        column: 'jainFriendly',
        type: 'bool',
        temporaryDefault: sql`false`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Dish',
        column: 'prepMinutes',
        type: 'int4',
        temporaryDefault: sql`0`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Dish',
        column: 'spiceLevel',
        type: 'int4',
        temporaryDefault: sql`0`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Dish',
        column: 'vegType',
        type: 'text',
        temporaryDefault: sql`''`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Restaurant',
        column: 'lat',
        type: 'float8',
        temporaryDefault: sql`0`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Restaurant',
        column: 'lng',
        type: 'float8',
        temporaryDefault: sql`0`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Restaurant',
        column: 'openHours',
        type: 'text',
        temporaryDefault: sql`''`,
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Restaurant',
        column: 'priceBand',
        type: 'int4',
        temporaryDefault: sql`0`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
