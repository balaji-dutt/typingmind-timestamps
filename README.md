# typingmind-timestamps

A [TypingMind extension](https://docs.typingmind.com/typingmind-extensions) that adds the send time to each of your messages in the request that goes to the model, for example:

```
What changed since yesterday?

[sent Sun 2026-12-20 14:32 GMT+8]
```

TypingMind's `{local_date}` and `{local_time}` system-prompt variables give the model the current date and hour only, so in a long chat the model can't tell when earlier messages were sent or that the day rolled over. The stamp comes from each message's stored `createdAt`, so the same message gets the same stamp on every request and prompt caching keeps working. Your stored chat and the UI are not changed.

## Install

Settings → Advanced → Extensions, add:

```
https://cdn.jsdelivr.net/gh/balaji-dutt/typingmind-timestamps@v0.1.0/typingmind-timestamps.js
```

Then restart TypingMind. Extensions sync to your other devices with Preferences.

Tell the model what the stamps are. A line like this in your system prompt is enough:

```
My messages end with a tag like `[sent Sun 2026-12-20 14:32 GMT+8]`, added by the client. It records when I sent that message; the tag on my latest message is the current local time. Don't repeat the tags.
```

## Scope

- Request formats: OpenAI Responses API (`input`) and Chat Completions (`messages`). Anthropic and Gemini requests pass through unchanged.
- Only user messages are stamped. Assistant messages and tool calls are left alone.
- Messages without a stored `createdAt` (older chats) go out unstamped.
- It reads TypingMind's IndexedDB (`keyval-store`, `CHAT_<id>`), which is undocumented. If an update changes that layout, stamps stop appearing; requests still go through.

## Settings

Set per device in the browser console:

```js
localStorage.setItem('tmTimestamps.config', JSON.stringify({ dryRun: true, debug: true }))
```

- `enabled` (default `true`)
- `dryRun` (default `false`): log what would be stamped, send the request unchanged
- `debug` (default `false`): log each decision with the `[tm-timestamps]` prefix

`window.__tmTimestamps.history` holds the last 20 decisions. If an extension breaks the app, load `https://www.typingmind.com/?safe_mode=1` to start without extensions.

## Tests

```bash
node --test test/
```
