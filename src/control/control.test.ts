import { ChannelType, PermissionFlagsBits, PermissionsBitField, type Message } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTROL_TOPIC_MARKER } from '../constants.js';
import { GUILD_ID, flush, makeCtx, makeLibrary, makeSound } from '../interactions/__tests__/fakes.js';
import type { PlayResult, TrackInfo } from '../types.js';
import { createControlHook, validateControlPayload } from './control.js';

const SELF = '100000000000000001';
const FRANK = '200000000000000002';
const OTHER_BOT = '300000000000000003';
const HUMAN = '400000000000000004';
const BOT_MEMBER = '400000000000000005';
const VC = '500000000000000005';
const VC_OTHER = '500000000000000006';
const CONTROL = '600000000000000006';
const ELSEWHERE = '600000000000000007';
const USE = [PermissionFlagsBits.UseSoundboard];

const track = (title: string): TrackInfo => ({
  id: title,
  title,
  source: { type: 'library', label: title, url: null, libraryName: title },
  requester: { id: HUMAN, displayName: 'Alice' },
  volume: 100,
  requestedAt: new Date(0),
  playlistIndex: 0,
  playlistSize: 1,
});

const okResult: PlayResult = {
  ok: true,
  tracks: [track('Airhorn')],
  startedNow: true,
  queuePosition: 0,
  source: track('Airhorn').source,
};

const play = (extra: Record<string, unknown> = {}) => ({
  bravebot: 'control',
  v: 1,
  cmd: 'play',
  sound: 'airhorn',
  voiceChannelId: VC,
  requestedBy: HUMAN,
  ...extra,
});
const control = (cmd: 'skip' | 'stop', extra: Record<string, unknown> = {}) => ({
  bravebot: 'control',
  v: 1,
  cmd,
  voiceChannelId: VC,
  requestedBy: HUMAN,
  ...extra,
});

interface Setup {
  readonly allow?: string[];
  readonly authorId?: string;
  readonly authorBot?: boolean;
  readonly channelId?: string;
  readonly publicControl?: boolean;
  readonly content?: string | object;
  /** Voice channel the requester is in. */
  readonly memberVoice?: string | null;
  readonly memberPerms?: bigint[];
  readonly botChannelId?: string | null;
  readonly ready?: boolean;
}

function setup(o: Setup = {}) {
  const base = makeCtx({
    library: makeLibrary([makeSound('s1', 'Airhorn')]),
    botChannelId: o.botChannelId ?? null,
    ready: o.ready,
  });
  // The player succeeds by default, so a ❌ can only come from the check under test.
  base.playersMock.play.mockResolvedValue(okResult);
  base.playersMock.skip.mockReturnValue({ skipped: track('A'), next: null });
  base.playersMock.stop.mockReturnValue({ stopped: track('A'), cleared: 0 });
  const ctx = { ...base, config: { ...base.config, controlBotIds: o.allow ?? [FRANK] } };
  const everyone = {};
  const text = (id: string, topic: string | null, isPublic = false) => ({
    id,
    type: ChannelType.GuildText,
    topic,
    guild: { roles: { everyone } },
    permissionsFor: () => new PermissionsBitField(isPublic ? [PermissionFlagsBits.ViewChannel] : []),
    isVoiceBased: () => false,
  });
  const voice = (id: string) => ({ id, type: ChannelType.GuildVoice, isVoiceBased: () => true });
  const cache = new Map<string, unknown>([
    [CONTROL, text(CONTROL, `Frank -> bravebot. ${CONTROL_TOPIC_MARKER}`, o.publicControl)],
    [ELSEWHERE, text(ELSEWHERE, 'general chat')],
    [VC, voice(VC)],
    [VC_OTHER, voice(VC_OTHER)],
  ]);
  const memberVoice = o.memberVoice === undefined ? VC : o.memberVoice;
  const member = (id: string, bot: boolean) => ({
    id,
    user: { id, bot, username: 'alice' },
    displayName: 'Alice',
    voice: { channelId: memberVoice, channel: memberVoice ? { id: memberVoice, type: ChannelType.GuildVoice } : null },
    permissionsIn: () => new PermissionsBitField(o.memberPerms ?? USE),
  });
  const fetch = vi.fn(async (id: string) => {
    if (id === HUMAN) return member(HUMAN, false);
    if (id === BOT_MEMBER) return member(BOT_MEMBER, true);
    throw new Error('Unknown Member');
  });
  const react = vi.fn(async (_emoji: string) => undefined);
  const content = o.content ?? play();
  const message = {
    id: 'msg-1',
    content: typeof content === 'string' ? content : JSON.stringify(content),
    author: { id: o.authorId ?? FRANK, bot: o.authorBot ?? true },
    client: { user: { id: SELF } },
    channelId: o.channelId ?? CONTROL,
    guildId: GUILD_ID,
    guild: { id: GUILD_ID, channels: { cache }, members: { fetch } },
    inGuild: () => true,
    react,
  } as unknown as Message;
  return { ctx, message, react, fetch };
}

/** Run one control message through a fresh hook; returns the reaction (or null for none). */
async function run(o: Setup = {}) {
  const s = setup(o);
  await createControlHook()(s.ctx, s.message);
  await flush();
  const reaction = s.react.mock.calls[0]?.[0] ?? null;
  const acted = ['play', 'skip', 'stop'].some((k) => s.ctx.playersMock[k as 'play'].mock.calls.length > 0);
  return { ...s, reaction, acted };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('validateControlPayload', () => {
  it('accepts the three commands and defaults the mode', () => {
    expect(validateControlPayload(play())).toEqual({
      cmd: 'play',
      sound: 'airhorn',
      mode: 'interrupt',
      voiceChannelId: VC,
      requestedBy: HUMAN,
    });
    expect(validateControlPayload(play({ mode: 'queue' }))).toMatchObject({ mode: 'queue' });
    expect(validateControlPayload(control('skip'))).toEqual({ cmd: 'skip', voiceChannelId: VC, requestedBy: HUMAN });
    expect(validateControlPayload(control('stop'))).toEqual({ cmd: 'stop', voiceChannelId: VC, requestedBy: HUMAN });
  });

  it.each([
    ['not an object', 'play'],
    ['an array', [play()]],
    ['the wrong tag', play({ bravebot: 'sound' })],
    ['another version', play({ v: 2 })],
    ['an unknown command', play({ cmd: 'leave' })],
    ['an unknown key', play({ url: 'https://example.com/a.mp3' })],
    ['a sound on skip', control('skip', { sound: 'airhorn' })],
    ['a mode on stop', control('stop', { mode: 'queue' })],
    ['a non-snowflake channel', play({ voiceChannelId: 'general' })],
    ['a numeric channel id', play({ voiceChannelId: 5000005 })],
    ['a missing requester', play({ requestedBy: undefined })],
    ['a non-snowflake requester', play({ requestedBy: '<@400000000000000004>' })],
    ['a missing sound', play({ sound: undefined })],
    ['a non-string sound', play({ sound: 5 })],
    ['an invalid sound name', play({ sound: 'a\nb' })],
    ['a too long sound name', play({ sound: 'x'.repeat(33) })],
    ['an unknown mode', play({ mode: 'loud' })],
  ])('rejects %s', (_label, payload) => {
    expect(validateControlPayload(JSON.parse(JSON.stringify(payload)))).toBeNull();
  });
});

describe('control hook: what it listens to', () => {
  it('does nothing when CONTROL_BOT_IDS is empty', async () => {
    const { reaction, fetch } = await run({ allow: [] });
    expect(reaction).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ignores humans, bots outside the allow-list and its own messages', async () => {
    for (const o of [{ authorBot: false }, { authorId: OTHER_BOT }, { authorId: SELF, allow: [SELF, FRANK] }]) {
      const r = await run(o);
      expect(r.reaction).toBeNull();
      expect(r.acted).toBe(false);
    }
  });

  it('ignores other channels and a control channel @everyone can view', async () => {
    for (const o of [{ channelId: ELSEWHERE }, { publicControl: true }]) {
      const r = await run(o);
      expect(r.reaction).toBeNull();
      expect(r.acted).toBe(false);
    }
  });
});

function expectRejected(r: Awaited<ReturnType<typeof run>>): void {
  expect(r.reaction).toBe('❌');
  expect(r.acted).toBe(false);
}

describe('control hook: rejections (❌)', () => {
  it('rejects malformed, foreign and oversized content', async () => {
    expectRejected(await run({ content: 'play airhorn please' }));
    expectRejected(await run({ content: '{"bravebot":"control",' }));
    expectRejected(await run({ content: play({ cmd: 'volume' }) }));
    expectRejected(await run({ content: JSON.stringify(play()) + ' '.repeat(1000) }));
  });

  it('accepts a ```json fenced payload', async () => {
    const s = setup({ content: 'sure!\n```json\n' + JSON.stringify(play()) + '\n```' });
    s.ctx.playersMock.play.mockResolvedValue(okResult);
    await createControlHook()(s.ctx, s.message);
    expect(s.react).toHaveBeenCalledWith('✅');
  });

  it('rejects a voiceChannelId that is not a voice channel of this server', async () => {
    expectRejected(await run({ content: play({ voiceChannelId: CONTROL }) }));
    expectRejected(await run({ content: play({ voiceChannelId: '700000000000000007' }) }));
  });

  it('rejects a requester who is unknown, a bot, or not in that voice channel', async () => {
    expectRejected(await run({ content: play({ requestedBy: '800000000000000008' }) }));
    expectRejected(await run({ content: play({ requestedBy: BOT_MEMBER }) }));
    expectRejected(await run({ memberVoice: VC_OTHER }));
    const absent = await run({ memberVoice: null, content: control('stop'), botChannelId: VC });
    expect(absent.reaction).toBe('❌');
    expect(absent.ctx.playersMock.stop).not.toHaveBeenCalled();
  });

  it("applies /play's permission check to the requester and logs the denial", async () => {
    const { reaction, ctx } = await run({ memberPerms: [] });
    expect(reaction).toBe('❌');
    expect(ctx.playersMock.play).not.toHaveBeenCalled();
    expect(ctx.logged).toEqual([
      expect.objectContaining({
        type: 'failure',
        reason: 'missing-permission',
        action: 'control hook play',
        user: { id: HUMAN, displayName: 'Alice' },
        controlBotId: FRANK,
      }),
    ]);
  });

  it("applies /skip's rule: the requester must be in the bot's voice channel", async () => {
    const { reaction, ctx } = await run({ content: control('skip'), botChannelId: VC_OTHER });
    expect(reaction).toBe('❌');
    expect(ctx.playersMock.skip).not.toHaveBeenCalled();
    expect(ctx.logged[0]).toMatchObject({ type: 'failure', reason: 'not-in-bot-channel', controlBotId: FRANK });
  });

  it('rejects an unknown sound and never plays URLs', async () => {
    const { reaction, ctx } = await run({ content: play({ sound: 'https://example.com/a.mp3' }) });
    expect(reaction).toBe('❌');
    expect(ctx.playersMock.play).not.toHaveBeenCalled();
    expect(ctx.logged[0]).toMatchObject({ type: 'failure', reason: 'sound-not-found', controlBotId: FRANK });
  });

  it('rejects when the player fails', async () => {
    const s = setup();
    s.ctx.playersMock.play.mockResolvedValue({
      ok: false,
      code: 'join-failed',
      message: 'Could not join',
      source: okResult.source,
    } satisfies PlayResult);
    await createControlHook()(s.ctx, s.message);
    expect(s.react).toHaveBeenCalledWith('❌');
  });
});

describe('control hook: commands (✅)', () => {
  it('plays a library sound by case-insensitive name as the requester, in the requested mode', async () => {
    const s = setup({ content: play({ mode: 'queue' }) });
    s.ctx.playersMock.play.mockResolvedValue(okResult);
    await createControlHook()(s.ctx, s.message);
    await flush();
    expect(s.react).toHaveBeenCalledWith('✅');
    expect(s.ctx.playersMock.play).toHaveBeenCalledWith(
      expect.objectContaining({
        guildId: GUILD_ID,
        voiceChannelId: VC,
        requester: { id: HUMAN, displayName: 'Alice' },
        source: { type: 'library', sound: expect.objectContaining({ id: 's1', name: 'Airhorn' }) },
        mode: 'queue',
        volume: 100,
        via: 'control',
      }),
    );
    expect(s.ctx.logged).toEqual([expect.objectContaining({ type: 'play', via: 'control', controlBotId: FRANK })]);
  });

  it('skips and stops in the bot channel', async () => {
    const skip = setup({ content: control('skip'), botChannelId: VC });
    skip.ctx.playersMock.skip.mockReturnValue({ skipped: track('A'), next: null });
    await createControlHook()(skip.ctx, skip.message);
    await flush();
    expect(skip.react).toHaveBeenCalledWith('✅');
    expect(skip.ctx.logged[0]).toMatchObject({ type: 'skip', user: { id: HUMAN }, controlBotId: FRANK });

    const stop = setup({ content: control('stop'), botChannelId: VC });
    stop.ctx.playersMock.stop.mockReturnValue({ stopped: track('A'), cleared: 2 });
    await createControlHook()(stop.ctx, stop.message);
    await flush();
    expect(stop.react).toHaveBeenCalledWith('✅');
    expect(stop.ctx.logged[0]).toMatchObject({ type: 'stop', cleared: 2, controlBotId: FRANK });
  });

  it('reacts ❌ to skip when nothing is playing', async () => {
    const s = setup({ content: control('skip'), botChannelId: VC });
    s.ctx.playersMock.skip.mockReturnValue(null);
    await createControlHook()(s.ctx, s.message);
    expect(s.react).toHaveBeenCalledWith('❌');
  });
});

describe('control hook: rate limit', () => {
  it('answers at most 10 control messages per guild per minute, then goes silent', async () => {
    let now = 0;
    const hook = createControlHook(() => now);
    const s = setup({ content: 'garbage' });
    for (let i = 0; i < 12; i++) await hook(s.ctx, s.message);
    expect(s.react).toHaveBeenCalledTimes(10);

    now = 59_999;
    await hook(s.ctx, s.message);
    expect(s.react).toHaveBeenCalledTimes(10);

    now = 60_000;
    await hook(s.ctx, s.message);
    expect(s.react).toHaveBeenCalledTimes(11);
  });

  it('does not count ignored messages', async () => {
    const hook = createControlHook(() => 0);
    const ignored = setup({ channelId: ELSEWHERE });
    for (let i = 0; i < 20; i++) await hook(ignored.ctx, ignored.message);
    const s = setup({ content: 'garbage' });
    await hook(s.ctx, s.message);
    expect(s.react).toHaveBeenCalledTimes(1);
  });
});
