import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';

describe('loadConfig', () => {
  it('requires DISCORD_BOT_TOKEN', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({ DISCORD_BOT_TOKEN: '   ' })).toThrow(ConfigError);
  });

  it('reads the token and treats an empty SLACK_WEBHOOK as unset', () => {
    expect(loadConfig({ DISCORD_BOT_TOKEN: 'abc', SLACK_WEBHOOK: '' })).toEqual({
      discordToken: 'abc',
      slackWebhook: null,
      controlBotIds: [],
    });
    expect(loadConfig({ DISCORD_BOT_TOKEN: 'abc', SLACK_WEBHOOK: '  ' }).slackWebhook).toBeNull();
    expect(loadConfig({ DISCORD_BOT_TOKEN: 'abc' }).slackWebhook).toBeNull();
  });

  it('parses CONTROL_BOT_IDS (empty or unset = off) and rejects non-ids', () => {
    expect(loadConfig({ DISCORD_BOT_TOKEN: 'abc', CONTROL_BOT_IDS: ' ' }).controlBotIds).toEqual([]);
    expect(
      loadConfig({ DISCORD_BOT_TOKEN: 'abc', CONTROL_BOT_IDS: '111111111111111111, 222222222222222222,' }).controlBotIds,
    ).toEqual(['111111111111111111', '222222222222222222']);
    expect(() => loadConfig({ DISCORD_BOT_TOKEN: 'abc', CONTROL_BOT_IDS: '111111111111111111,frank' })).toThrow(
      ConfigError,
    );
  });

  it('keeps a configured SLACK_WEBHOOK', () => {
    expect(loadConfig({ DISCORD_BOT_TOKEN: 'abc', SLACK_WEBHOOK: 'https://hooks.slack.com/x' }).slackWebhook).toBe(
      'https://hooks.slack.com/x',
    );
  });
});
