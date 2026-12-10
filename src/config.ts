/**
 * Environment configuration. Env is the ONLY configuration source.
 *
 * - DISCORD_BOT_TOKEN (required)
 * - SLACK_WEBHOOK (optional; empty/whitespace is treated as unset)
 * - CONTROL_BOT_IDS (optional; comma-separated bot user ids allowed to use the control hook;
 *   empty/unset turns the control hook off)
 */
import { SNOWFLAKE } from './library/format.js';

export interface Config {
  readonly discordToken: string;
  /** Slack incoming-webhook URL, or null when unset/empty. */
  readonly slackWebhook: string | null;
  /** Bot user ids allowed to send control messages; empty = control hook off. */
  readonly controlBotIds: readonly string[];
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const discordToken = env.DISCORD_BOT_TOKEN?.trim();
  if (!discordToken) {
    throw new ConfigError('DISCORD_BOT_TOKEN is required but was not set');
  }
  const slack = env.SLACK_WEBHOOK?.trim();
  const controlBotIds = (env.CONTROL_BOT_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  const badId = controlBotIds.find((id) => !SNOWFLAKE.test(id));
  if (badId !== undefined) {
    throw new ConfigError(`CONTROL_BOT_IDS must be comma-separated Discord user ids, got "${badId}"`);
  }
  return {
    discordToken,
    slackWebhook: slack ? slack : null,
    controlBotIds,
  };
}
