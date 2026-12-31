jest.mock('axios');

const WEBHOOK = 'https://discord.test/api/webhooks/123/abc';

// WEBHOOK_URL is read once at import time, so each test loads a fresh copy of the module.
function loadDiscord(webhook: string | undefined) {
  if (webhook === undefined) delete process.env.DISCORD_WEBHOOK_URL;
  else process.env.DISCORD_WEBHOOK_URL = webhook;
  jest.resetModules();
  // axios must come from the same registry as discord.ts, or the mock below would be a different instance.
  /* eslint-disable @typescript-eslint/no-var-requires */
  const mockedPost = (require('axios') as { post: jest.Mock }).post;
  const discord = require('../discord') as typeof import('../discord');
  /* eslint-enable @typescript-eslint/no-var-requires */
  return { ...discord, mockedPost };
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

describe('buildEmbed', () => {
  const { buildEmbed } = loadDiscord(WEBHOOK);

  it('builds a task.created embed with assignee and creator', () => {
    const embed = buildEmbed({
      event: 'task.created', task_title: 'Write docs', assignee_id: 'u1', actor_id: 'u2',
    });

    expect(embed?.title).toContain('New Task Created');
    expect(embed?.description).toBe('**Write docs**');
    expect(embed?.fields).toEqual([
      { name: 'Assigned to', value: 'u1', inline: true },
      { name: 'Created by', value: 'u2', inline: true },
    ]);
  });

  it('adds a Due field only when due_date is present', () => {
    const embed = buildEmbed({
      event: 'task.created', task_title: 'T', assignee_id: 'u1', actor_id: 'u2', due_date: '2026-12-31T12:00:00Z',
    });

    const due = embed?.fields?.find((f) => f.name === 'Due');
    expect(due?.value).toMatch(/2026/);
  });

  it.each([
    ['DONE', 0x61BD4F],
    ['IN_PROGRESS', 0xFF8B00],
    ['CANCELLED', 0x97A0AF],
    ['TODO', 0x0079BF],
  ])('colours a status change to %s', (newStatus, color) => {
    const embed = buildEmbed({
      event: 'task.status_updated', task_title: 'T', old_status: 'TODO', new_status: newStatus, actor_id: 'u1',
    });

    expect(embed?.color).toBe(color);
  });

  it('shows readable status labels and falls back to the raw value for unknown statuses', () => {
    const embed = buildEmbed({
      event: 'task.status_updated', task_title: 'T', old_status: 'IN_PROGRESS', new_status: 'WEIRD', actor_id: 'u1',
    });

    expect(embed?.fields?.[0].value).toBe('In Progress');
    expect(embed?.fields?.[1].value).toBe('WEIRD');
  });

  it('builds a comment.created embed quoting the comment', () => {
    const embed = buildEmbed({
      event: 'comment.created', task_title: 'T', comment_text: 'looks good', actor_id: 'u1',
    });

    expect(embed?.title).toContain('New Comment');
    expect(embed?.description).toContain('> looks good');
  });

  it('returns null for events it does not notify about', () => {
    expect(buildEmbed({ event: 'task.deleted', task_title: 'T' })).toBeNull();
    expect(buildEmbed({})).toBeNull();
  });
});

describe('sendToDiscord', () => {
  const embed = { title: 't', color: 1, timestamp: 'now' };

  it('posts the embed to the webhook', async () => {
    const { sendToDiscord, mockedPost } = loadDiscord(WEBHOOK);
    mockedPost.mockResolvedValue({ status: 204 });

    await sendToDiscord(embed);

    expect(mockedPost).toHaveBeenCalledWith(WEBHOOK, { embeds: [embed] });
  });

  it('skips the call when no webhook is configured', async () => {
    const { sendToDiscord, mockedPost } = loadDiscord(undefined);

    await sendToDiscord(embed);

    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('does not throw when Discord rejects the request', async () => {
    const { sendToDiscord, mockedPost } = loadDiscord(WEBHOOK);
    mockedPost.mockRejectedValue({ response: { status: 429 } });

    await expect(sendToDiscord(embed)).resolves.toBeUndefined();
  });
});
