# bravebot

A multi-server Discord soundboard bot. It plays one-off audio files, links (direct audio, YouTube, SoundCloud and anything else [yt-dlp](https://github.com/yt-dlp/yt-dlp) supports) and a saved per-server sound library into your voice channel. It also posts voice-channel activity notices and turns them into voice stats.

Docker images are published on [Docker Hub](https://hub.docker.com/r/marksansome11/bravebot).

The bot is **stateless**. It keeps nothing on local disk and uses no database. Anything that has to persist, such as the sound library, is stored in Discord. In-memory indexes are rebuilt from Discord on startup and whenever the bot joins a server.

## Features

### Soundboard

- **Sources:** an uploaded audio file, a URL (a direct audio link or any page yt-dlp can extract, playlists included) or a saved library sound.
- **Plays into your voice channel.** You must be in a voice channel, and the audio plays there. You can't play into a channel you're not in.
- **Overlap:** by default a new sound **interrupts** the current one. Only the current track is replaced, so queued items still play afterwards. Choose `mode: queue` to append it instead.
- **Playlists:** every item is enqueued. The chosen mode applies to the first item, and the rest are queued after it. To queue a whole YouTube playlist, paste the playlist page link (`youtube.com/playlist?list=…`). A video link that also carries a list (`watch?v=…&list=…`) plays just that video.
- **Stage channels are not supported** (the bot would join as a muted listener). Use a regular voice channel.
- Links to private or local addresses (localhost, LAN, link-local and similar) are rejected.
- **Volume:** 0–200% (default 100%). Set it per play, or change the current track live with `/volume`.
- **One channel per server.** If the bot is already in a different voice channel of the server, playing or not, the request is rejected. Join that channel, or ask someone there to use `/leave`.
- **The bot stays in the voice channel** after a sound ends, so Discord's join and leave sounds don't play around every sound. `/stop` and `/skip` don't make it leave. It leaves right away, even in the middle of a sound, when:
  - no people are left in its channel (other bots don't count),
  - someone uses `/leave`,
  - an admin moves it into an empty channel, or
  - it is disconnected.

  There is no idle timeout. If everyone leaves while a sound is still loading, the bot doesn't join. After a restart the bot isn't in any channel until the next sound.
- There is no length limit.
- `/stop` and `/leave` also cancel a sound that is still loading (for example a large playlist that is still being read).

### Sound library

- Saved sounds live in a private, bot-created text channel, `#soundboard-library`, with one bot-authored message per sound. A message holds parseable metadata and either the re-uploaded audio file or a saved link.
- Saved links store **only the link**. They are resolved fresh with yt-dlp or a direct fetch on every play. A saved playlist link enqueues all of its items.
- Names are unique per server, case-insensitive and 1–32 characters long.
- The bot finds its channels by a marker in the channel **topic** (`bravebot:library`, `bravebot:log`), so admins can rename them safely. A channel is created only if no marked channel exists at all. A marked channel must stay private: if `@everyone` can view it, the bot will not use it and will not create a replacement either, so the soundboard stays unavailable in that server (with an explanation in the bot's logs) until **View Channel** is denied to `@everyone` again. Your saved sounds are never hidden behind a new, empty library.
- If one of these channels is deleted while the bot runs, the bot re-discovers or recreates it. A recreated library starts empty. Deleting a sound's message by hand removes that sound.
- If setup fails for a server (for example the bot lacks **Manage Channels**), commands reply that the soundboard isn't ready and the bot retries setup automatically, at most once a minute, when the soundboard is next used. Restarting the bot also retries.

### Admin log

The private channel `#soundboard-log` records:

- every play: who, what, when, which voice channel, interrupt or queue, volume and playlist item count
- stop, skip, volume and leave actions (the bot leaving on its own because nobody is left in its channel is not logged)
- library adds, renames and deletes
- failures and denials, such as not being in voice, a missing permission, the bot being busy elsewhere, a bad URL, an extraction or playback error, or voice stats that could not be read (viewing stats is not logged)

For one-off uploads, only the filename and link are logged. The file is not re-attached.

### Library and log visibility

Both channels are created with `@everyone` denied **View Channel** and an explicit allow for the bot itself. Server **Administrators** can always see them. The bot does **not** sync roles. To let another role see the library or log, add a permission overwrite for that role on the channel yourself. The bot never rewrites overwrites on a channel it has already discovered.

### Voice activity notices

When a member connects to, disconnects from or moves between voice channels, the bot posts to the server's [system channel](https://support.discord.com/hc/en-us/articles/213224807), for example `@alice has connected to #General` or `@alice has changed channels from #General to #Gaming`. Mute, deafen and other same-channel changes are ignored. Bots are ignored, and nothing is posted when the server has no system channel.

If `SLACK_WEBHOOK` is set, the same notices are mirrored to Slack using plain names instead of mentions. Slack failures are logged and never crash the bot.

### Voice stats

`/stats` turns the voice activity notices into stats for the last 1–365 days (default 30):

- **`/stats server`** is a paged summary of the server: **Overview** (time in voice, people, calls and the trend against the previous period of the same length), **People** (time, sessions, marathons, streaks, night owls), **Social** (pairs, groups, best friends, social glue, who starts and who closes calls), **Channels**, **Times** (an hour × weekday heatmap and prime time) and **Records** (longest call, biggest party, busiest day, longest session, longest streak).
- **`/stats user`** is a "Wrapped"-style card for one person (you by default): rank, total time and trend, sessions, top channel, best friend and crew, signature hour, streaks, night owl share, calls started and closed, and a one-line persona.
- **`/stats channel`** shows the same pages for one voice channel (without the Channels page).

Replies are private and come with a **Share** button that posts the current view to the channel. Anyone can page through a shared post. Stats never ping anyone: people are shown by name (server display name, then username, then "Former member").

How it works:

- **Data source:** the join/leave/move notices the bot itself posted in the system channel, including the ones from the old Python version of the bot (same account, same text). Notices posted by anyone else are ignored, and so are bots. If you delete notices, they drop out of the stats. If the server never had a system channel, or the bot can't read it, there are no stats.
- **No storage:** the first `/stats` after a restart reads up to two years of the system channel's history into memory, which can take a little while. After that, every new notice is added as it's posted. Nothing is written to disk.
- **Time zone:** days, hours, streaks and the heatmap use Eastern time (`America/Toronto`).
- **Leaves and moves:** a leave or move notice from the channel the bot thought the person was in is always trusted, however long the session before it was.
- **Missed leaves:** while the bot was down, it may have missed someone leaving. "Last seen" below means their last notice, or a startup that saw them in voice. The bot only assumes a missed leave when:
  - someone joins again, or leaves or moves out of a different channel than the bot thought they were in, more than 12 hours after they were last seen. The old session is cut off 12 hours after they were last seen.
  - the bot sees someone in voice (at startup or when you run `/stats`) who was last seen more than 12 hours ago. The old session is cut off the same way, so someone who stays in voice for more than 12 hours with no notice shows 12 hours until they leave.
  - someone the bot thought was in voice is gone at startup (or when you run `/stats`). Their session ends at the bot's last notice before that point, and never more than 12 hours after they were last seen.
  - someone joins a different channel without leaving the first one. The old session ends at the new join.

  These sessions count as estimated.
- **Startup and now:** people who are already in voice when the bot starts are counted from startup, since the bot can't know when they joined. People in voice right now count up to now.
- **Streaks:** a streak day needs at least 1 minute in voice. Streaks count over all the cached history (up to two years), whatever `days` you pick, so a 7-day view can still show a 40-day streak. The longest-streak record only considers people with time in the period.
- **Calls started and closed:** these only count joins and leaves the bot actually saw. A call that was already going when the bot started has no starter, and a call whose last person's leave (or move away) wasn't seen has no closer.
- **Prime time and heatmap:** the average number of people in voice in each weekday hour of the period (2-hour blocks on the heatmap). An hour only partly inside the period counts as at least 30 minutes, so a few seconds at the edge can't win prime time.
- **Rankings:** totals, time together and records include everyone. Rankings by ratio or average (average session, night owl, calls started and closed) only include people with at least 3 sessions and 1 hour in voice during the period, so one long visit doesn't top the chart.
- **Footer:** it says how many sessions in the period were estimated (on a `/stats user` card, only that person's), and it warns when the history doesn't reach back to the start of the period.

### ping

A message that is exactly `ping` gets the reply `pong`.

### Control hook

Optional. Lets another bot that you trust (for example a voice assistant) ask bravebot to play a saved library sound, skip or stop, on behalf of a person in voice. It is off unless `CONTROL_BOT_IDS` is set.

**Setup** (per server):

1. Create a **private** text channel by hand (bravebot never creates it). Deny **View Channel** to `@everyone`.
2. Put `bravebot:control` anywhere in the channel **topic**.
3. Give both bots access on that channel: the other bot needs **View Channel** and **Send Messages**; bravebot needs **View Channel**, **Read Message History** and **Add Reactions** (Add Reactions is not in the invite permissions below, so add it on the channel). No extra gateway intent is needed: adding a reaction does not need `GuildMessageReactions`.
4. Set `CONTROL_BOT_IDS` to the other bot's user id (comma-separate several) and restart bravebot.

If several channels have the marker, the oldest private one is used, as with the library. A marked channel that `@everyone` can view is ignored entirely.

**Protocol:** the other bot posts a JSON object in the control channel, bare or in a ` ```json ` block:

| `cmd` | Fields | Does the same as |
| --- | --- | --- |
| `play` | `"sound"`: library sound name (exact, case-insensitive), optional `"mode"`: `"interrupt"` (default) or `"queue"` | `/play sound` |
| `skip` | none | `/skip` |
| `stop` | none | `/stop` |

Every message also carries `"bravebot":"control"`, `"v":1`, `"voiceChannelId"` (the voice channel to act in) and `"requestedBy"` (the user id of the person who asked), for example:

```json
{"bravebot":"control","v":1,"cmd":"play","sound":"Airhorn","mode":"queue","voiceChannelId":"123456789012345678","requestedBy":"234567890123456789"}
```

bravebot answers only with a reaction on that message: ✅ when the command was carried out or queued, ❌ when it was rejected or failed. There is no reply message; the details go to the admin log.

**Security:**

- Only messages from a bot listed in `CONTROL_BOT_IDS`, in the private control channel, are read. Humans, other bots and bravebot's own messages are ignored.
- Unknown fields, wrong types, malformed ids or names and messages over 1000 characters are rejected. Only saved library sounds can be played, never URLs or uploads.
- `requestedBy` must be a person (not a bot) who is in `voiceChannelId` right now. The command then runs through the same code as the slash command, as that person: `play` needs **Use Soundboard** in that voice channel and is refused while bravebot is busy in another channel; `skip` and `stop` need that person to be in bravebot's voice channel. The other bot can never do more than the person could do themselves.
- Admin log entries for these actions show the person and end with "via control hook from bot … on behalf of …".
- At most 10 control messages per server per minute get an answer; the rest are ignored without a reaction, so two bots can never loop.

## Commands

| Command | Description | Who can use it |
| --- | --- | --- |
| `/play` | Play exactly one of `attachment`, `url` or `sound` (autocomplete). Optional `mode` (`interrupt`\|`queue`) and `volume` (0–200). | **Use Soundboard** in your voice channel |
| `/soundboard` | Shows a private, paginated button panel of library sounds. Clicking a button plays that sound. | **Use Soundboard** in your voice channel |
| Message menu → **Apps → Play in my voice channel** | Plays the first audio attachment of a message. | **Use Soundboard** in your voice channel |
| `/stop` | Stops playback and clears the queue. The bot stays in the channel. | Anyone in the bot's voice channel |
| `/skip` | Skips to the next queued item, or ends the current one if the queue is empty. The bot stays in the channel. | Anyone in the bot's voice channel |
| `/volume level` | Changes the volume (0–200) of the current track. | Anyone in the bot's voice channel |
| `/leave` | Stops playback, clears the queue and makes the bot leave the voice channel. | Anyone in the bot's voice channel |
| `/sound add name (attachment\|url)` | Saves a sound to the library. | **Create Expressions** |
| `/sound rename sound name` | Renames a library sound. | **Create Expressions** for sounds you added, **Manage Expressions** for any sound |
| `/sound delete sound` | Deletes a library sound. | **Create Expressions** for sounds you added, **Manage Expressions** for any sound |
| `/stats server [days]` | Voice stats for the whole server, in pages. `days` is 1–365 (default 30). | Anyone |
| `/stats user [user] [days]` | One person's voice stats card (default: you). | Anyone |
| `/stats channel channel [days]` | Voice stats for one voice channel. | Anyone |
| `/info` | Bot version, uptime, features and the stats cache status. | Anyone |

All commands work only in servers. Permissions are checked when a command runs, and every reply is ephemeral (visible only to you). `/stats` replies also have a **Share** button that posts them to the channel. Commands are registered globally on startup, and Discord may take a few minutes to show new or changed commands.

## Discord setup

1. Create an application at <https://discord.com/developers/applications> and add a **Bot**.
2. Under **Bot → Privileged Gateway Intents**, enable **Message Content Intent**. The `ping` → `pong` feature needs it.
3. Copy the bot token into `DISCORD_BOT_TOKEN`.
4. Invite the bot with the **`bot`** and **`applications.commands`** scopes and the permissions below:

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_APPLICATION_ID&scope=bot+applications.commands&permissions=3263504
   ```

### Gateway intents

| Intent | Why |
| --- | --- |
| `Guilds` | Servers, channels and slash commands |
| `GuildVoiceStates` | Finding the caller's voice channel, leaving once nobody is left in the bot's channel, posting voice notices and seeing who is in voice right now for `/stats` |
| `GuildMessages` | Receiving `ping` and control hook messages, and message deletes (library sounds and voice notices deleted by hand) |
| `MessageContent` (privileged) | Reading message content for `ping` and the control hook |

### Bot permissions (`3263504`)

| Permission | Why |
| --- | --- |
| Manage Channels | Creating `#soundboard-library` and `#soundboard-log` |
| View Channels | Seeing channels, including its own private ones |
| Send Messages | Library entries, the admin log, voice notices and `pong` |
| Embed Links | Library and log messages |
| Attach Files | Re-uploading saved sound files to the library |
| Read Message History | Rebuilding the library index, fetching fresh attachment URLs and reading past voice notices for `/stats` |
| Connect | Joining voice channels |
| Speak | Playing audio |

The bot also needs to be able to view and send in the server's system channel for voice notices. `/stats` reads that channel's history, so it also needs **View Channels** and **Read Message History** there. Both are already in `3263504`; only a channel permission overwrite that denies them to the bot gets in the way.

## Configuration

Configuration comes only from environment variables (see [`.env.example`](.env.example)):

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | yes | Bot token |
| `SLACK_WEBHOOK` | no | Slack incoming-webhook URL for mirroring voice notices. Leave it empty or unset to disable. |
| `CONTROL_BOT_IDS` | no | Comma-separated user ids of bots allowed to use the [control hook](#control-hook). Leave it empty or unset to turn the control hook off. |

## Running

### Docker (recommended)

```sh
docker run -d --name bravebot --restart unless-stopped \
  -e DISCORD_BOT_TOKEN=... \
  -e SLACK_WEBHOOK=... \
  marksansome11/bravebot:latest
```

Images are multi-arch (`linux/amd64`, `linux/arm64`), run as an unprivileged user and use `tini` as init (no `--init` flag needed). They include Node.js 22, ffmpeg and a pinned yt-dlp (with its YouTube challenge solver, using Node.js as the JavaScript runtime). Tags: `X.Y.Z`, `X.Y`, `X` and `latest` for releases (`latest` is always the newest release), and `edge` for the newest build of `main` (for testing, not a release).

### Docker Compose (local)

```sh
cp .env.example .env   # fill in DISCORD_BOT_TOKEN
docker compose up --build
```

## Local development

Requirements: Node.js 22 (>= 22.12), npm, plus **ffmpeg** and **yt-dlp** on your `PATH`. Install yt-dlp with `pip install --require-hashes -r docker/requirements.txt` to use the same versions as the image. YouTube extraction also needs a JavaScript runtime, which you can enable for Node.js with `--js-runtimes node` in your yt-dlp config (see [`docker/yt-dlp.conf`](docker/yt-dlp.conf)).

```sh
npm ci
cp .env.example .env   # fill in DISCORD_BOT_TOKEN
npm run dev            # tsx watch, loads .env

npm run typecheck
npm run lint
npm test
npm run build && npm start
```

Source layout:

| Path | Contents |
| --- | --- |
| `src/index.ts` | Entry point and event wiring |
| `src/playback/` | Source resolution (yt-dlp/ffmpeg), the pure queue state machine and the per-server player |
| `src/library/` | Library message format, name validation and the Discord-backed store |
| `src/guild/` | Channel discovery and creation, and the admin log |
| `src/interactions/` | Slash commands (including `/stats` and `/info`), the button panel, the context menu, autocomplete and permission checks |
| `src/voice-activity/` | Voice join/leave/move notices and the Slack mirror |
| `src/stats/` | Voice stats: parsing notices, rebuilding sessions, computing and rendering the stats, and the in-memory history cache |
| `src/ping/` | The ping → pong reply |

Unit tests are `*.test.ts` files that sit next to the code they test, run with [vitest](https://vitest.dev).

## Releases and images

Development is trunk-based: changes merge to `main` over time through pull requests. Two workflows run:

- [`.github/workflows/pr.yaml`](.github/workflows/pr.yaml) checks pull requests (see [Pull request checks](#pull-request-checks)). It holds no secrets.
- [`.github/workflows/main.yaml`](.github/workflows/main.yaml) runs on pushes to `main` and is the only workflow that can publish images.

On `main`:

1. Every push to `main` runs typecheck, lint, tests and a TypeScript build. Install scripts are disabled, so no dependency code runs at install time.
2. If the checks pass, [release-please](https://github.com/googleapis/release-please) opens or updates a **release PR** from the [Conventional Commits](https://www.conventionalcommits.org/) on `main` (`feat:` → minor, `fix:` → patch, `feat!:` or `BREAKING CHANGE:` → major). It bumps `package.json` and `CHANGELOG.md`.
3. Every passing push builds the image natively on an amd64 and an arm64 runner, smoke-tests it on each, and pushes it to Docker Hub as **`edge`**: the latest `main`, for testing, not a release.
4. Merging the release PR tags `vX.Y.Z` and creates the GitHub release. That push's image is also tagged `X.Y.Z`, `X.Y`, `X` and **`latest`**, so `latest` always means the latest release.

If checks fail, nothing is built, tagged or released. If release-please ever tags an older commit (the release PR was merged while `main` was failing, then released by a later passing push), that tag is checked again and built separately, and `edge` comes from the newer push.

If a release image fails to publish, use **Re-run failed jobs** (build artifacts are kept 7 days). Re-runs never move tags backwards: `edge` only moves if that commit is still `main`'s head, and `latest`, `X` and `X.Y` only if that release is still the newest (`X.Y.Z` is always pushed). "Re-run all jobs" only rebuilds `edge`. To replace a release whose image never published, cut a new release.

The image jobs use the `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` secrets from the `production` environment, which only `main` may use. The arm64 jobs use GitHub's `ubuntu-26.04-arm` runner, which is free only for public repositories.

**Prerequisite:** release-please opens its release PR with the workflow's `GITHUB_TOKEN`, so the repository must allow that. Enable **Settings → Actions → General → Workflow permissions → "Allow GitHub Actions to create and approve pull requests"**. GitHub holds PR checks for PRs created this way until someone with write access clicks **Approve workflows to run** on the release PR.

### Pull request checks

This is a public repository, so pull requests (from forks, and Renovate's dependency branches) run untrusted code: the PR's own changes, plus dependency code that lint, tests and the build load even with install scripts disabled. The PR workflow is built so that code has nothing worth stealing:

- It triggers only on `pull_request`, never `pull_request_target`, `workflow_run` or `issue_comment`, which run with the repository's secrets and write access.
- The token is read-only, no secrets or environments are referenced, nothing is pushed or logged into, and no caches are written that `main` could later restore.
- Jobs run on fresh GitHub-hosted VMs. Never add self-hosted runners to this repository.
- It runs the same checks as `main` (including a check that every `package-lock.json` entry comes from registry.npmjs.org with an integrity hash) and builds and smoke-tests both image architectures without pushing.
- Fork PRs wait for maintainer approval before any workflow runs (**Settings → Actions → General → "Require approval for all external contributors"**).
- `main.yaml` re-runs the checks on the merged commit before anything is built or published, so a PR that edits `pr.yaml` to fake a green check still can't ship an image.

Before approving or merging, read changes to `.github/**`, `package.json`, `package-lock.json`, `Dockerfile`, `docker/**` and `.npmrc` closely. Ask outside contributors to leave lockfile changes out and regenerate them yourself.

### Dependency pinning and updates

Every dependency is pinned to an exact version, and [Renovate](https://docs.renovatebot.com/) ([`renovate.json`](renovate.json)) keeps the pins current. Install the [Renovate GitHub App](https://github.com/apps/renovate) on the repository to enable it.

- **npm:** exact versions in `package.json` (`.npmrc` sets `save-exact`), with `package-lock.json` pinning everything transitive.
- **Python (yt-dlp):** [`docker/requirements.txt`](docker/requirements.txt) is a hash-pinned lockfile generated from [`docker/requirements.in`](docker/requirements.in) with `pip-compile`. The image installs it with `--require-hashes`.
- **Docker base image:** pinned by version and digest. The Dockerfile has no `# syntax=` line, so no floating frontend image is pulled.
- **GitHub Actions:** pinned by commit SHA. Runners are pinned by version label, including the labels in the docker-build matrix; Renovate moves all of them together in one PR.
- **Workflow tool pins:** `NODE_VERSION`, `BUILDX_VERSION` and `BUILDKIT_IMAGE` (tag and digest) at the top of both `main.yaml` and `pr.yaml` (keep them identical), updated by Renovate through their `# renovate:` comments. `NODE_VERSION` is grouped with the Dockerfile's node image so they stay in sync. Node stays on 22 LTS; majors are manual.
- **Supply-chain delay:** Renovate doesn't propose a new version until it's 7 days old, so compromised releases are usually caught and pulled first. Security fixes from vulnerability alerts skip the delay by design; review them by hand.
- **Transitive dependencies** in both lockfiles are refreshed monthly by Renovate's lock file maintenance. These PRs aren't covered by the delay, so review the lockfile diff for new packages before merging.
- Debian packages (ffmpeg, python3, tini, build tools) are deliberately not version-pinned. The base image digest fixes the Debian release, and each build picks up the latest security patches.

Renovate's commit types feed release-please:

- `fix(deps)`: runtime dependencies (npm production packages, the Docker base image, the yt-dlp lockfile, lock file maintenance). They land in the next release PR as a patch bump. The release and its image are cut when that release PR is merged. Until then, `edge` picks them up.
- `chore(deps)`: dev tooling, GitHub Actions and workflow tool pins. No release.
- Renovate PRs run the PR checks automatically (they're branches in this repository, so they aren't approval-gated, which is why the PR workflow must never hold secrets). Automerge is off: merge by hand after reviewing.
