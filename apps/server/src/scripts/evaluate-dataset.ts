import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseEvaluationDataset,
} from '../evaluation/fixtures.js';
import {
  hashDataset,
  runEvaluation,
  summarizeEvaluation,
  type EvaluationMode,
} from '../evaluation/runner.js';

interface CliOptions {
  mode: EvaluationMode;
  limit: number;
  output: string;
  help: boolean;
}

function parseArguments(args: readonly string[]): CliOptions {
  let mode: EvaluationMode = 'deterministic';
  let limit = 40;
  let output = '.cache/evaluation.json';
  let help = false;

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') {
      help = true;
    } else if (argument === '--live-gemini') {
      mode = 'live-gemini';
    } else if (argument === '--limit') {
      const value = args[index + 1];
      if (value === undefined || !/^\d+$/.test(value)) {
        throw new Error('--limit requires an integer from 25 through 40.');
      }
      index += 1;
      limit = Number(value);
    } else if (argument === '--output') {
      const value = args[index + 1];
      if (!value) throw new Error('--output requires a path.');
      index += 1;
      output = value;
    } else {
      throw new Error(`Unknown option: ${argument}`);
    }
  }

  if (!Number.isInteger(limit) || limit < 25 || limit > 40) {
    throw new Error('--limit must be an integer from 25 through 40.');
  }
  return { mode, limit, output, help };
}

function helpText(): string {
  return [
    'Usage: npm run evaluate -- [options]',
    '',
    'Options:',
    '  --limit <25..40>    Evaluate the first N validated intents (default: 40).',
    '  --live-gemini       Deliberately enable Gemini; requires GEMINI_API_KEY.',
    '  --output <path>     JSON report path (default: .cache/evaluation.json).',
    '  --help              Show this help.',
    '',
    'Both modes use the local in-memory MCP/commerce harness. No Neon connection or real order is used.',
  ].join('\n');
}

async function readJsonFile(path: string): Promise<{ text: string; value: unknown }> {
  const text = await readFile(path, 'utf8');
  return { text, value: JSON.parse(text) as unknown };
}

async function main(): Promise<void> {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(helpText());
    return;
  }

  const scriptDirectory = dirname(fileURLToPath(import.meta.url));
  const datasetDirectory = resolve(
    scriptDirectory,
    '../../../../data/dataset/twiggy_genie_v1',
  );
  const [intents, restaurants, dishes] = await Promise.all([
    readJsonFile(resolve(datasetDirectory, 'intents.json')),
    readJsonFile(resolve(datasetDirectory, 'restaurants.json')),
    readJsonFile(resolve(datasetDirectory, 'dishes.json')),
  ]);
  const dataset = parseEvaluationDataset({
    intents: intents.value,
    restaurants: restaurants.value,
    dishes: dishes.value,
  });
  const datasetHash = hashDataset({
    intents: intents.text,
    restaurants: restaurants.text,
    dishes: dishes.text,
  });

  const report = await runEvaluation(dataset, {
    mode: options.mode,
    limit: options.limit,
    datasetHash,
    ...(options.mode === 'live-gemini'
      ? { apiKey: process.env['GEMINI_API_KEY'] }
      : {}),
  });
  const outputPath = resolve(process.cwd(), options.output);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(summarizeEvaluation(report));
  console.log(`JSON report: ${outputPath}`);
}

try {
  await main();
} catch (error) {
  console.error(
    'Dataset evaluation failed:',
    error instanceof Error ? error.message : 'Unknown error',
  );
  process.exitCode = 1;
}
