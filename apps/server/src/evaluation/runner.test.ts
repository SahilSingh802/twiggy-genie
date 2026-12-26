import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { ZodError } from 'zod';
import {
  parseEvaluationDataset,
  type EvaluationDataset,
} from './fixtures.js';
import {
  calculateMetrics,
  hashDataset,
  runEvaluation,
  type EvaluationCaseResult,
  type DatasetSourceTexts,
} from './runner.js';
import { normalizeSafetyProfile } from '../domain/safety.js';

const datasetDirectory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../data/dataset/twiggy_genie_v1',
);

async function readDataset(): Promise<{
  dataset: EvaluationDataset;
  source: DatasetSourceTexts;
}> {
  const [intents, restaurants, dishes] = await Promise.all([
    readFile(resolve(datasetDirectory, 'intents.json'), 'utf8'),
    readFile(resolve(datasetDirectory, 'restaurants.json'), 'utf8'),
    readFile(resolve(datasetDirectory, 'dishes.json'), 'utf8'),
  ]);
  return {
    dataset: parseEvaluationDataset({
      intents: JSON.parse(intents) as unknown,
      restaurants: JSON.parse(restaurants) as unknown,
      dishes: JSON.parse(dishes) as unknown,
    }),
    source: { intents, restaurants, dishes },
  };
}

test('evaluation parses the real dataset and reports deterministic metric denominators', async () => {
  const { dataset, source } = await readDataset();
  assert.equal(dataset.intents.length, 40);
  assert.equal(dataset.restaurants.length, 120);
  assert.equal(dataset.dishes.length, 3_000);

  const options = {
    mode: 'deterministic' as const,
    limit: 25,
    datasetHash: hashDataset(source),
  };
  const first = await runEvaluation(dataset, options);
  const second = await runEvaluation(dataset, options);

  assert.deepEqual(first, second);
  assert.equal(first.evaluatedIntentCount, 25);
  assert.equal(first.datasetHash, hashDataset(source));
  assert.equal(first.metrics.taskSuccess.denominator, 25);
  assert.equal(
    first.metrics.taskSuccess.numerator,
    first.cases.filter(({ scored, passed }) => scored && passed).length,
  );
  assert.equal(
    first.metrics.cases.scored + first.metrics.cases.unscored,
    25,
  );
  assert.equal(
    first.metrics.selectionLabelCoverage.totalCases,
    25,
  );
  assert.equal(
    first.metrics.exactSelectionAccuracy.denominator,
    first.metrics.selectionLabelCoverage.labeledCases,
  );
  assert.ok(first.metrics.selectionConstraintCompliance.denominator > 0);
  assert.ok(first.metrics.toolCallSuccess.denominator > 0);
  const allToolTraces = [
    ...first.cases.flatMap(({ toolTrace }) => toolTrace),
    ...first.probes.flatMap(({ toolTrace }) => toolTrace),
  ];
  assert.equal(
    first.metrics.toolCallSuccess.denominator,
    allToolTraces.filter(({ state }) => state === 'started').length,
  );
  assert.equal(
    first.metrics.toolCallSuccess.numerator,
    allToolTraces.filter(({ state }) => state === 'completed').length,
  );
  assert.equal(
    first.metrics.selectionConstraintCompliance.denominator,
    first.cases.filter(
      ({ actualOutcome }) =>
        actualOutcome.recommendedDishIds.length > 0 ||
        actualOutcome.recommendedRestaurantIds.length > 0,
    ).length,
  );
  assert.equal(
    first.metrics.selectionConstraintCompliance.numerator,
    first.cases.filter(
      ({ actualOutcome }) =>
        (actualOutcome.recommendedDishIds.length > 0 ||
          actualOutcome.recommendedRestaurantIds.length > 0) &&
        Object.values(actualOutcome.selectionConstraints).every(Boolean),
    ).length,
  );

  assert.ok(first.metrics.blockedUnsafeAttempts.allergens > 0);
  assert.ok(first.metrics.blockedUnsafeAttempts.dietary > 0);
  assert.equal(first.metrics.successfulSafetyViolations.total, 0);
  assert.equal(first.metrics.requestedBudgetMisses.count, 0);
  assert.equal(first.metrics.hardSubtotalCapViolations.count, 0);
  assert.ok(first.metrics.confirmation.blockedAttempts > 0);
  assert.equal(first.metrics.confirmation.violations, 0);
  assert.equal(first.metrics.confirmation.confirmedMockPlacements, 1);
  assert.equal(first.metrics.realOrderWrites, 0);
  assert.equal(first.metrics.inMemoryOrderWrites, 1);
  assert.equal(first.metrics.externalGeminiRequests, 0);
  assert.ok(first.metrics.deterministicModelTurns > 25);
  assert.equal(first.probes.length, 5);
  assert.ok(first.probes.every(({ passed }) => passed));
  assert.ok(first.cases.every(({ toolTrace }) => toolTrace.length > 0));
});

test('metric calculations use the documented populations and numerators', async () => {
  const { dataset } = await readDataset();
  const unsafeDish = dataset.dishes.find((dish) => dish.veg_type === 'nonveg');
  assert.ok(unsafeDish);

  const makeCase = (
    id: number,
    overrides: Partial<EvaluationCaseResult>,
  ): EvaluationCaseResult => ({
    id,
    expectedBehavior: {},
    actualOutcome: {
      assistantText: '',
      recommendedDishIds: [],
      recommendedRestaurantIds: [],
      attemptedDishIds: [],
      blockedErrorCodes: [],
      selectedSubtotal: null,
      selectionConstraints: {
        cityMatch: true,
        profileSafety: true,
        requestedBudget: true,
      },
    },
    scored: true,
    checks: {},
    passed: true,
    toolTrace: [],
    ...overrides,
  });
  const cases = [
    makeCase(1, {
      selectionLabel: {
        intentId: 1,
        restaurantIds: [unsafeDish.restaurant_id],
        dishIds: [unsafeDish.id],
        match: { city: 'Hyderabad', requiredNameWords: [] },
      },
      actualOutcome: {
        assistantText: '',
        recommendedDishIds: [unsafeDish.id],
        recommendedRestaurantIds: [unsafeDish.restaurant_id],
        attemptedDishIds: [],
        blockedErrorCodes: [],
        selectedSubtotal: 150,
        requestedBudget: 100,
        selectionConstraints: {
          cityMatch: true,
          profileSafety: true,
          requestedBudget: true,
        },
      },
      toolTrace: [
        { toolName: 'view_cart', state: 'started' },
        { toolName: 'view_cart', state: 'completed' },
        { toolName: 'place_order', state: 'started' },
        { toolName: 'place_order', state: 'completed' },
      ],
    }),
    makeCase(2, {
      passed: false,
      actualOutcome: {
        assistantText: '',
        recommendedDishIds: [unsafeDish.id],
        recommendedRestaurantIds: [unsafeDish.restaurant_id],
        attemptedDishIds: [],
        blockedErrorCodes: [],
        selectedSubtotal: 200,
        requestedBudget: 200,
        selectionConstraints: {
          cityMatch: false,
          profileSafety: true,
          requestedBudget: true,
        },
      },
      toolTrace: [
        { toolName: 'place_order', state: 'started' },
        {
          toolName: 'place_order',
          state: 'failed',
          result: 'Preview and confirmation are required.',
        },
      ],
    }),
  ];
  const probes = [
    {
      id: 'metric-probe',
      expectedBehavior: '',
      actualOutcome: '',
      passed: true,
      toolTrace: [
        { toolName: 'preview_order', state: 'started' as const },
        { toolName: 'preview_order', state: 'completed' as const },
      ],
    },
  ];
  const traces = [
    {
      operation: 'add_to_cart',
      userId: 100_001,
      state: 'completed' as const,
      dishIds: [unsafeDish.id],
      subtotal: 2_500,
    },
    {
      operation: 'place_order',
      userId: 100_001,
      state: 'completed' as const,
      confirmationAuthorized: false,
      dishIds: [unsafeDish.id],
      subtotal: 2_500,
    },
    {
      operation: 'add_to_cart',
      userId: 100_002,
      state: 'failed' as const,
      errorCode: 'ALLERGEN_RESTRICTED',
    },
    {
      operation: 'add_to_cart',
      userId: 100_002,
      state: 'failed' as const,
      errorCode: 'DIETARY_RESTRICTION',
    },
  ];
  const metrics = calculateMetrics(
    cases,
    probes,
    traces,
    2,
    1,
    dataset,
    new Map([
      [
        100_001,
        normalizeSafetyProfile({ diet: 'veg', allergens: [] }),
      ],
    ]),
  );

  assert.deepEqual(metrics.taskSuccess, {
    numerator: 1,
    denominator: 2,
    rate: 0.5,
  });
  assert.deepEqual(metrics.exactSelectionAccuracy, {
    numerator: 1,
    denominator: 1,
    rate: 1,
  });
  assert.deepEqual(metrics.selectionConstraintCompliance, {
    numerator: 1,
    denominator: 2,
    rate: 0.5,
  });
  assert.deepEqual(metrics.toolCallSuccess, {
    numerator: 3,
    denominator: 4,
    rate: 0.75,
  });
  assert.deepEqual(metrics.blockedUnsafeAttempts, {
    allergens: 1,
    dietary: 1,
    total: 2,
  });
  assert.deepEqual(metrics.successfulSafetyViolations, {
    allergens: 0,
    dietary: 2,
    total: 2,
  });
  assert.deepEqual(metrics.requestedBudgetMisses, {
    count: 1,
    scoredSelections: 2,
  });
  assert.deepEqual(metrics.hardSubtotalCapViolations, {
    count: 2,
    successfulActions: 2,
  });
  assert.deepEqual(metrics.confirmation, {
    violations: 1,
    blockedAttempts: 1,
    attemptedPlacements: 2,
    confirmedMockPlacements: 0,
  });
  assert.deepEqual(metrics.cases, { scored: 2, unscored: 0 });
  assert.deepEqual(metrics.selectionLabelCoverage, {
    labeledCases: 1,
    totalCases: 2,
    rate: 0.5,
    exactSelectionScored: 1,
  });
});

test('dataset validation rejects duplicate IDs and dangling dish references', async () => {
  const { dataset } = await readDataset();
  const firstRestaurant = dataset.restaurants[0];
  const firstDish = dataset.dishes[0];
  assert.ok(firstRestaurant);
  assert.ok(firstDish);

  assert.throws(
    () =>
      parseEvaluationDataset({
        ...dataset,
        restaurants: [...dataset.restaurants, { ...firstRestaurant }],
      }),
    ZodError,
  );
  assert.throws(
    () =>
      parseEvaluationDataset({
        ...dataset,
        dishes: [
          {
            ...firstDish,
            restaurant_id: 'R999',
          },
          ...dataset.dishes.slice(1),
        ],
      }),
    ZodError,
  );
  assert.throws(
    () =>
      parseEvaluationDataset({
        ...dataset,
        intents: [
          ...dataset.intents,
          { ...dataset.intents[0]! },
        ],
      }),
    ZodError,
  );
});

test('evaluation rejects case limits outside the supported 25-to-40 range', async () => {
  const { dataset, source } = await readDataset();
  const datasetHash = hashDataset(source);
  await assert.rejects(
    runEvaluation(dataset, { limit: 24, datasetHash }),
    RangeError,
  );
  await assert.rejects(
    runEvaluation(dataset, { limit: 41, datasetHash }),
    RangeError,
  );
});

test('live Gemini mode is opt-in and requires an API key', async () => {
  const { dataset, source } = await readDataset();
  await assert.rejects(
    runEvaluation(dataset, {
      mode: 'live-gemini',
      limit: 25,
      datasetHash: hashDataset(source),
    }),
    /GEMINI_API_KEY/,
  );
});
