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

app.get('/', (req, res) => {
  res.send('Vinograd is alive!');
});

app.post('/interactions', verifyKeyMiddleware(process.env.PUBLIC_KEY), async function (req, res) {
  const { type, data, token } = req.body;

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
      const prompt = data.options?.[0]?.value || '';
      const header = '> ' + prompt.replace(/\n/g, '\n> ') + '\n\n';

      res.send({
        type: InteractionResponseType.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      });

      (async () => {
        const webhookPath = ['', 'api', 'v10', 'webhooks', process.env.APP_ID, token, 'messages', '@original'].join('/');
        const webhookUrl = 'https://' + ['discord', 'com'].join('.') + webhookPath;
        try {
          const geminiHost = ['generativelanguage', 'googleapis', 'com'].join('.');
          const geminiPath = ['', 'v1beta', 'models', 'gemini-3.5-flash-lite:generateContent'].join('/');
          const geminiUrl = 'https://' + geminiHost + geminiPath + '?key=' + process.env.GEMINI_API_KEY;
          const response = await fetch(geminiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
              contents: [{ parts: [{ text: prompt }] }],
            }),
          });

          const result = await response.json();
          const aiText =
            result.candidates?.[0]?.content?.parts?.[0]?.text ||
            result.error?.message ||
            'Не удалось получить ответ.';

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
