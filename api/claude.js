import { requireSession } from '../server/requireSession.js'
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!await requireSession(req, res)) return
  const input = req.body
  if (!Array.isArray(input?.messages) || !input.messages.length ||
      input.model !== 'claude-sonnet-5' || !Number.isInteger(input.max_tokens) ||
      input.max_tokens < 1 || input.max_tokens > 4096 ||
      (input.betaHeader && input.betaHeader !== 'pdfs-2024-09-25')) {
    return res.status(400).json({ error: 'Invalid message request' })
  }

  const { betaHeader, ...body } = req.body;

  const headers = {
    'Content-Type': 'application/json',
    'x-api-key': process.env.ANTHROPIC_API_KEY,
    'anthropic-version': '2023-06-01',
  };
  if (betaHeader) headers['anthropic-beta'] = betaHeader;

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const data = await response.json();
  return res.status(response.status).json(data);
}
