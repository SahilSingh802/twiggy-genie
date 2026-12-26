#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/c60a4c99e9e7d2ef820ef7e229f45e4b2100eb87998cd5595c9a6c95a8fba221/contract';
import endContract from '../../snapshots/c60a4c99e9e7d2ef820ef7e229f45e4b2100eb87998cd5595c9a6c95a8fba221/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/eca9b0cf33875bfb37371dd489ae21463c208f5e0f5aa75f5f28dd0d7cc2373b/contract';
import startContract from '../../snapshots/eca9b0cf33875bfb37371dd489ae21463c208f5e0f5aa75f5f28dd0d7cc2373b/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, lit } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'Dish',
        column: col('rating', 'float8', {
          notNull: true,
          default: lit(0),
          codecRef: { codecId: 'pg/float8@1' },
        }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
