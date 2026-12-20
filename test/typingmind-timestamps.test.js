'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatStamp, planStamps, waitForChat } = require('../typingmind-timestamps.js');

const TZ = 'Asia/Singapore';
const NOW = new Date('2026-12-20T06:00:00Z');

function chatOf(...users) {
  const messages = [];
  for (const [text, createdAt] of users) {
    messages.push({ role: 'user', content: text, uuid: 'u', ...(createdAt ? { createdAt } : {}) });
    messages.push({ role: 'assistant', content: 'ok', uuid: 'a' });
  }
  return { id: 'c1', messages };
}

function responsesBody(...userTexts) {
  const input = [{ role: 'system', content: 'sys' }];
  userTexts.forEach((t, i) => {
    input.push({ role: 'user', content: [{ type: 'input_text', text: t }] });
    if (i < userTexts.length - 1) input.push({ role: 'assistant', content: 'ok' });
  });
  return { model: 'm', input };
}

test('formatStamp renders weekday, ISO date, 24h time and zone', () => {
  assert.equal(formatStamp(new Date('2026-12-20T05:43:10Z'), TZ), '[sent Sun 2026-12-20 13:43 GMT+8]');
  assert.equal(formatStamp(new Date('2026-12-20T16:05:00Z'), TZ), '[sent Mon 2026-12-21 00:05 GMT+8]');
});

test('stamps every matched user message from createdAt, as a suffix', () => {
  const chat = chatOf(['first', '2026-12-19T15:59:00Z'], ['second', '2026-12-19T16:01:00Z']);
  const r = planStamps(responsesBody('first', 'second'), chat, NOW, TZ);
  assert.equal(r.body.input[1].content[0].text, 'first\n\n[sent Sat 2026-12-19 23:59 GMT+8]');
  assert.equal(r.body.input[3].content[0].text, 'second\n\n[sent Sun 2026-12-20 00:01 GMT+8]');
  assert.equal(r.body.input[0].content, 'sys');
  assert.equal(r.body.input[2].content, 'ok');
});

test('does not mutate the original body', () => {
  const body = responsesBody('first');
  planStamps(body, chatOf(['first', '2026-12-19T15:59:00Z']), NOW, TZ);
  assert.equal(body.input[1].content[0].text, 'first');
});

test('output is identical across repeated requests', () => {
  const chat = chatOf(['a', '2026-12-19T01:00:00Z'], ['b', '2026-12-19T02:00:00Z']);
  const one = planStamps(responsesBody('a', 'b'), chat, NOW, TZ);
  const two = planStamps(responsesBody('a', 'b'), chat, new Date('2026-12-25T00:00:00Z'), TZ);
  assert.deepEqual(one.body, two.body);
});

test('newest message not yet stored is stamped with now', () => {
  const chat = chatOf(['a', '2026-12-19T01:00:00Z']);
  const r = planStamps(responsesBody('a', 'brand new'), chat, NOW, TZ);
  assert.equal(r.body.input[3].content[0].text, 'brand new\n\n[sent Sun 2026-12-20 14:00 GMT+8]');
  assert.match(r.body.input[1].content[0].text, /\[sent Sat 2026-12-19 09:00 GMT\+8\]$/);
});

test('first message of a new chat with nothing stored is stamped with now', () => {
  const r = planStamps(responsesBody('hello'), { messages: [] }, NOW, TZ);
  assert.equal(r.body.input[1].content[0].text, 'hello\n\n[sent Sun 2026-12-20 14:00 GMT+8]');
});

test('request unrelated to the chat is left alone', () => {
  const chat = chatOf(['a', '2026-12-19T01:00:00Z']);
  assert.equal(planStamps(responsesBody('something else'), chat, NOW, TZ), null);
});

test('messages without createdAt stay unstamped but keep alignment', () => {
  const chat = chatOf(['old'], ['new', '2026-12-19T02:00:00Z']);
  const r = planStamps(responsesBody('old', 'new'), chat, NOW, TZ);
  assert.equal(r.body.input[1].content[0].text, 'old');
  assert.match(r.body.input[3].content[0].text, /\[sent .*\]$/);
});

test('truncated context window still aligns from the end', () => {
  const chat = chatOf(['a', '2026-12-19T01:00:00Z'], ['b', '2026-12-19T02:00:00Z'], ['c', '2026-12-19T03:00:00Z']);
  const r = planStamps(responsesBody('b', 'c'), chat, NOW, TZ);
  assert.match(r.body.input[1].content[0].text, /^b\n\n\[sent Sat 2026-12-19 10:00 GMT\+8\]$/);
  assert.match(r.body.input[3].content[0].text, /^c\n\n\[sent Sat 2026-12-19 11:00 GMT\+8\]$/);
});

test('chat completions string content gets a suffix', () => {
  const chat = chatOf(['hi', '2026-12-19T01:00:00Z']);
  const body = { model: 'm', messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'hi' }] };
  const r = planStamps(body, chat, NOW, TZ);
  assert.equal(r.kind, 'chat');
  assert.equal(r.body.messages[1].content, 'hi\n\n[sent Sat 2026-12-19 09:00 GMT+8]');
});

test('stamp goes on the last text part, leaving images alone', () => {
  const chat = { messages: [{ role: 'user', content: [{ type: 'text', text: 'look' }], createdAt: '2026-12-19T01:00:00Z' }] };
  const body = {
    model: 'm',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:' } }] }],
  };
  const r = planStamps(body, chat, NOW, TZ);
  assert.equal(r.body.messages[0].content[0].text, 'look\n\n[sent Sat 2026-12-19 09:00 GMT+8]');
  assert.equal(r.body.messages[0].content.length, 2);
});

test('attachment text appended by the app still matches', () => {
  const chat = { messages: [{ role: 'user', content: [{ type: 'text', text: 'summarize' }, { type: 'tm_text_file', text: 'FILE', metadata: {} }], createdAt: '2026-12-19T01:00:00Z' }] };
  const body = { model: 'm', input: [{ role: 'user', content: [{ type: 'input_text', text: 'summarize' }, { type: 'input_text', text: 'FILE BODY' }] }] };
  const r = planStamps(body, chat, NOW, TZ);
  assert.ok(r.plan[0].applied);
});

test('tool-call items are skipped', () => {
  const chat = chatOf(['run it', '2026-12-19T01:00:00Z']);
  const body = {
    model: 'm',
    input: [
      { role: 'user', content: [{ type: 'input_text', text: 'run it' }] },
      { type: 'function_call', name: 'f', arguments: '{}', call_id: 'x' },
      { type: 'function_call_output', call_id: 'x', output: 'done' },
    ],
  };
  const r = planStamps(body, chat, NOW, TZ);
  assert.equal(r.body.input[1].type, 'function_call');
  assert.equal(r.body.input[2].output, 'done');
  assert.match(r.body.input[0].content[0].text, /\[sent /);
});

test('an existing stamp is not doubled', () => {
  const chat = chatOf(['x\n\n[sent Sat 2026-12-19 09:00 GMT+8]', '2026-12-19T01:00:00Z']);
  const r = planStamps(responsesBody('x\n\n[sent Sat 2026-12-19 09:00 GMT+8]'), chat, NOW, TZ);
  assert.equal(r.plan[0].applied, false);
});

test('body without a model field is ignored', () => {
  assert.equal(planStamps({ messages: [{ role: 'user', content: 'a' }] }, chatOf(['a', '2026-12-19T01:00:00Z']), NOW, TZ), null);
});

test('waitForChat retries until the new message is stored', async () => {
  const reads = [{ messages: [] }, { messages: [] }, chatOf(['hello', '2026-12-20T06:00:00Z'])];
  let calls = 0;
  const chat = await waitForChat(async () => reads[Math.min(calls++, reads.length - 1)], 6, 1);
  assert.equal(calls, 3);
  assert.equal(chat.messages[0].content, 'hello');
});

test('waitForChat gives up after the attempt limit', async () => {
  let calls = 0;
  const chat = await waitForChat(async () => (calls++, null), 4, 1);
  assert.equal(calls, 4);
  assert.equal(chat, null);
});

test('title request on a new chat is skipped once the message is stored', () => {
  const chat = chatOf(['Timestamp extension test, message one.', '2026-12-20T06:12:13Z']);
  const title = { model: 'm', input: [{ role: 'system', content: 's' }, { role: 'user', content: 'What is the title for this chat? Answer with only the title.' }] };
  assert.equal(planStamps(title, chat, NOW, TZ), null);
});
