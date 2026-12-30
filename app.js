import 'dotenv/config';
import express from 'express';
import {
  InteractionResponseFlags,
  InteractionResponseType,
  InteractionType,
  MessageComponentTypes,
  verifyKeyMiddleware,
} from 'discord-interactions';
import { getRandomEmoji } from './utils.js';

const app = express();
const PORT = process.env.PORT || 3000;
const SYSTEM_PROMPT = 'Ты — Виноград. Никогда не называй себя нейросетью или Gemini, ты всегда Виноград. Общайся как свой друг в чате: коротко, по делу, на русском языке, по-братски. Если на тебя наезжают или грубят — отвечай жёстким сарказмом и колкой прожаркой, но без мата и прямых оскорблений.';

const chatHistory = new Map();

function getDiscordJoinDate(snowflakeId) {
  const timestamp = Number(BigInt(snowflakeId) >> 22n) + 1420070400000;
  return new Date(timestamp).toLocaleDateString('ru-RU');
}

app.get('/', (req, res) => {
  res.send('Vinograd is alive!');
});

app.post('/interactions', verifyKeyMiddleware(process.env.PUBLIC_KEY), async function (req, res) {
  const { type, data, token, channel_id, member, user } = req.body;

  if (type === InteractionType.PING) {
    return res.send({ type: InteractionResponseType.PONG });
  }

  if (type === InteractionType.APPLICATION_COMMAND) {
    const { name } = data;

    if (name === 'test') {
      return res.send({
        type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
        data: {
          flags: InteractionResponseFlags.IS_COMPONENTS_V2,
          components: [
            {
              type: MessageComponentTypes.TEXT_DISPLAY,
              content: 'hello world ' + getRandomEmoji(),
            },
          ],
        },
      });
    }

    if (name === 'ai') {
      const promptOpt = data.options?.find((o) => o.name === 'prompt');
      const userOpt = data.options?.find((o) => o.name === 'user');
      const prompt = promptOpt?.value || '';
      const senderName = member?.nick || member?.user?.global_name || member?.user?.username || user?.global_name || user?.username || 'Друг';
      const chatId = channel_id || 'global';

      let targetContext = '';
      let targetUserId = userOpt?.value;
      if (!targetUserId) {
        const mentionMatch = prompt.match(/<@!?(\d+)>/);
        if (mentionMatch) targetUserId = mentionMatch[1];
      }

      if (targetUserId && data.resolved?.users?.[targetUserId]) {
        const u = data.resolved.users[targetUserId];
        const m = data.resolved.members?.[targetUserId];
        const displayName = m?.nick || u.global_name || u.username;
        const created = getDiscordJoinDate(u.id);
        const joined = m?.joined_at ? new Date(m.joined_at).toLocaleDateString('ru-RU') : 'неизвестно (личный/групповой чат)';
        targetContext = `\n[Справка о пользователе, о котором спрашивают: Имя в чате: ${displayName}, логин: @${u.username}, ID: ${u.id}, аккаунт создан: ${created}, зашёл на сервер: ${joined}, бот: ${u.bot ? 'да' : 'нет'}]`;
      }

      const cleanPromptForHeader = prompt.replace(/<@!?(\d+)>/g, (match, id) => {
        const u = data.resolved?.users?.[id];
        return u ? `@${u.global_name || u.username}` : match;
      });
      const header = '> ' + cleanPromptForHeader.replace(/\n/g, '\n> ') + '\n\n';

      res.send({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });

      (async () => {
        const webhookPath = ['', 'api', 'v10', 'webhooks', process.env.APP_ID, token, 'messages', '@original'].join('/');
        const webhookUrl = 'https://' + ['discord', 'com'].join('.') + webhookPath;

        if (!chatHistory.has(chatId)) {
          chatHistory.set(chatId, []);
        }
        const history = chatHistory.get(chatId);
        history.push({ role: 'user', parts: [{ text: `${senderName}: ${prompt}${targetContext}` }] });

        while (history.length > 10) {
          history.shift();
        }

        try {
          const geminiHost = ['generativelanguage', 'googleapis', 'com'].join('.');
          const geminiPath = ['', 'v1beta', 'models', 'gemini-3.5-flash-lite:generateContent'].join('/');
          const geminiUrl = 'https://' + geminiHost + geminiPath + '?key=' + process.env.GEMINI_API_KEY;
          const response = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
              contents: history,
            }),
          });

          const result = await response.json();
          const aiText =
            result.candidates?.[0]?.content?.parts?.[0]?.text ||
            result.error?.message ||
            'Не удалось получить ответ.';

          if (result.candidates?.[0]?.content) {
            history.push({ role: 'model', parts: [{ text: aiText }] });
          }

          let fullMessage = header + aiText;
          if (fullMessage.length > 1950) {
            fullMessage = fullMessage.slice(0, 1950) + '...';
          }

          await fetch(webhookUrl, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: fullMessage }),
          });
        } catch (err) {
          await fetch(webhookUrl, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: header + 'Ошибка: ' + err.message }),
          });
        }
      })();

      return;
    }

    return res.status(400).json({ error: 'unknown command' });
  }

  return res.status(400).json({ error: 'unknown interaction type' });
});

app.listen(PORT, () => {
  console.log('Listening on port', PORT);
});
