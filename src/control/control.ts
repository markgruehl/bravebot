/**
 * Control hook: an allow-listed bot (CONTROL_BOT_IDS) asks bravebot to play a library sound,
 * skip or stop, on behalf of a human who is in voice. Messages are only read from the guild's
 * private control channel (topic contains CONTROL_TOPIC_MARKER, created by an admin by hand).
 *
 * Every command runs through the same handlers as /play, /skip and /stop, as the requesting
 * human, so the bot can never do more than that human could. The result is a reaction on the
 * control message (✅ done/enqueued, ❌ rejected or failed); details go to the admin log.
 * At most CONTROL_RATE_LIMIT control messages per guild per window get any answer at all, so
 * two bots can never ping-pong.
 */
import type { ChatInputCommandInteraction, GuildMember, Message } from 'discord.js';
import {
  CONTROL_MAX_CONTENT_LENGTH,
  CONTROL_RATE_LIMIT,
  CONTROL_RATE_WINDOW_MS,
  CONTROL_TOPIC_MARKER,
  DEFAULT_PLAY_MODE,
  VOLUME_DEFAULT,
} from '../constants.js';
import { findMarkedChannel } from '../guild/setup.js';
import { handleSkipCommand, handleStopCommand } from '../interactions/controls.js';
import { executePlay } from '../interactions/play.js';
import { guildStateOf, logFailure, userRefOf } from '../interactions/reply.js';
import { PLAY_ACTION_BY_VIA } from '../interactions/validation.js';
import { SNOWFLAKE, parseJsonPayload } from '../library/format.js';
import { validateSoundName } from '../library/names.js';
import type { BotContext, PlayMode } from '../types.js';

export type ControlCommand =
  | {
      readonly cmd: 'play';
      readonly sound: string;
      readonly mode: PlayMode;
      readonly voiceChannelId: string;
      readonly requestedBy: string;
    }
  | { readonly cmd: 'skip' | 'stop'; readonly voiceChannelId: string; readonly requestedBy: string };

const BASE_KEYS = ['bravebot', 'v', 'cmd', 'voiceChannelId', 'requestedBy'];
const PLAY_KEYS = [...BASE_KEYS, 'sound', 'mode'];

/** Pure: strict shape check of a parsed control payload. Null for anything else. */
export function validateControlPayload(value: unknown): ControlCommand | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const obj = value as Record<string, unknown>;
  if (obj.bravebot !== 'control' || obj.v !== 1) return null;
  if (obj.cmd !== 'play' && obj.cmd !== 'skip' && obj.cmd !== 'stop') return null;
  const allowed = obj.cmd === 'play' ? PLAY_KEYS : BASE_KEYS;
  if (Object.keys(obj).some((key) => !allowed.includes(key))) return null;
  const { voiceChannelId, requestedBy } = obj;
  if (typeof voiceChannelId !== 'string' || !SNOWFLAKE.test(voiceChannelId)) return null;
  if (typeof requestedBy !== 'string' || !SNOWFLAKE.test(requestedBy)) return null;
  if (obj.cmd !== 'play') return { cmd: obj.cmd, voiceChannelId, requestedBy };
  if (typeof obj.sound !== 'string') return null;
  const name = validateSoundName(obj.sound);
  if (!name.ok) return null;
  if (obj.mode !== undefined && obj.mode !== 'interrupt' && obj.mode !== 'queue') return null;
  return { cmd: 'play', sound: name.name, mode: obj.mode ?? DEFAULT_PLAY_MODE, voiceChannelId, requestedBy };
}

/**
 * shortcut: the reused handlers take an interaction, so this supplies only the members they
 * touch (guildId, user, member, reply state and reply methods); extend it if they start
 * reading more. Replies are dropped: the reaction is the answer, the admin log has the details.
 */
function controlInteraction(guildId: string, member: GuildMember): ChatInputCommandInteraction<'cached'> {
  const interaction = {
    guildId,
    member,
    user: member.user,
    deferred: false,
    replied: false,
    deferReply: async () => {
      interaction.deferred = true;
    },
    reply: async () => {
      interaction.replied = true;
    },
    editReply: async () => {
      interaction.replied = true;
    },
    followUp: async () => undefined,
  };
  return interaction as unknown as ChatInputCommandInteraction<'cached'>;
}

/** Validate and run one control message. True when the command was carried out or enqueued. */
async function runCommand(ctx: BotContext, message: Message<true>): Promise<boolean> {
  const reject = (why: string): false => {
    console.warn(`[control] ${message.guildId}: rejected message ${message.id} from bot ${message.author.id}: ${why}`);
    return false;
  };
  if (message.content.length > CONTROL_MAX_CONTENT_LENGTH) return reject('content too long');
  const command = parseJsonPayload(message.content, validateControlPayload);
  if (!command) return reject('not a valid control payload');

  const voiceChannel = message.guild.channels.cache.get(command.voiceChannelId);
  if (!voiceChannel?.isVoiceBased()) return reject('voiceChannelId is not a voice channel in this server');
  const member = await message.guild.members.fetch(command.requestedBy).catch(() => null);
  if (!member || member.user.bot) return reject('requestedBy is not a human member of this server');
  if (member.voice.channelId !== voiceChannel.id) return reject('requestedBy is not in that voice channel');

  // Same handlers as the slash commands, as the requester. Each logs exactly one admin-log
  // event (success or failure); that event decides the reaction and is tagged with the bot.
  let done = false;
  const viaHook: BotContext = {
    ...ctx,
    adminLog: {
      log: (guildId, event) => {
        done = event.type !== 'failure';
        return ctx.adminLog.log(guildId, { ...event, controlBotId: message.author.id });
      },
    },
  };
  const interaction = controlInteraction(message.guildId, member);

  switch (command.cmd) {
    case 'play': {
      const state = guildStateOf(viaHook, message.guildId);
      const sound = state?.library.getByName(command.sound);
      if (!sound) {
        logFailure(viaHook, message.guildId, {
          reason: state ? 'sound-not-found' : 'not-ready',
          action: PLAY_ACTION_BY_VIA.control,
          user: userRefOf(interaction),
          voiceChannelId: voiceChannel.id,
          source: null,
          detail: state ? `requested: ${command.sound}` : null,
        });
        return false;
      }
      await executePlay(viaHook, interaction, {
        source: { type: 'library', sound },
        mode: command.mode,
        volume: VOLUME_DEFAULT,
        via: 'control',
      });
      break;
    }
    case 'skip':
      await handleSkipCommand(viaHook, interaction);
      break;
    case 'stop':
      await handleStopCommand(viaHook, interaction);
      break;
  }
  return done;
}

/**
 * MessageCreate handler for the control hook. `now` is injectable for the rate-limit tests.
 * Ignores everything that is not an allow-listed bot (never itself) in the guild's private
 * control channel, and, silently, anything over the per-guild rate limit.
 */
export function createControlHook(now: () => number = Date.now) {
  const recentByGuild = new Map<string, number[]>();
  const underRateLimit = (guildId: string): boolean => {
    const t = now();
    const recent = (recentByGuild.get(guildId) ?? []).filter((at) => t - at < CONTROL_RATE_WINDOW_MS);
    const allowed = recent.length < CONTROL_RATE_LIMIT;
    if (allowed) recent.push(t);
    recentByGuild.set(guildId, recent);
    return allowed;
  };

  return async function handleControlMessage(ctx: BotContext, message: Message): Promise<void> {
    const allowList = ctx.config.controlBotIds;
    if (allowList.length === 0) return;
    const { author } = message;
    if (!author.bot || author.id === message.client.user.id || !allowList.includes(author.id)) return;
    if (!message.inGuild()) return;
    // findMarkedChannel skips channels @everyone can view, so a public channel is never used.
    const controlChannel = findMarkedChannel(message.guild.channels.cache.values(), CONTROL_TOPIC_MARKER);
    if (controlChannel?.id !== message.channelId) return;
    if (!underRateLimit(message.guildId)) return;

    let ok = false;
    try {
      ok = await runCommand(ctx, message);
    } catch (err) {
      console.error('[control] command failed:', err);
    }
    await message.react(ok ? '✅' : '❌');
  };
}
