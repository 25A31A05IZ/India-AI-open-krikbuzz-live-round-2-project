import type { ScoringConfigDTO } from '../../shared/predictionTypes.ts';

function parseOptionalInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Returns prediction scoring rules.
 * Confirmed rule: +10 points for a correct run-bucket prediction, 0 points otherwise.
 * Optional env vars PREDICTION_CORRECT_POINTS / PREDICTION_INCORRECT_POINTS can override.
 */
export function getPredictionScoringConfig(): ScoringConfigDTO {
  const configuredCorrect = parseOptionalInt(process.env['PREDICTION_CORRECT_POINTS']);
  const configuredIncorrect = parseOptionalInt(process.env['PREDICTION_INCORRECT_POINTS']);

  if (configuredCorrect !== null || configuredIncorrect !== null) {
    const correctPoints = configuredCorrect ?? 10;
    const incorrectPoints = configuredIncorrect ?? 0;
    return {
      correctPoints,
      incorrectPoints,
      configured: true,
      note: `Configured via environment: +${correctPoints} pts for correct bucket, ${incorrectPoints} pts otherwise.`,
    };
  }

  return {
    correctPoints: 10,
    incorrectPoints: 0,
    configured: true,
    note: 'Official scoring rule: +10 points for a correct run-bucket prediction, 0 points for an incorrect prediction.',
  };
}
