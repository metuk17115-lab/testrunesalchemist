// netlify/edge-functions/ai.js
export default async function handler(request) {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const OPENAI_KEY = Deno.env.get('OPENAI_KEY');
  const DS_KEY = Deno.env.get('DS_KEY');

  if (!OPENAI_KEY && !DS_KEY) {
    return new Response(JSON.stringify({ error: 'No API key configured' }), {
      status: 500, headers: { 'Content-Type': 'application/json' }
    });
  }

  let body;
  try { body = await request.json(); }
  catch { return new Response(JSON.stringify({ error: 'Invalid JSON' }), { status: 400 }); }

  const { messages, max_tokens } = body;
  if (!messages || !Array.isArray(messages)) {
    return new Response(JSON.stringify({ error: 'messages required' }), { status: 400 });
  }

  if (OPENAI_KEY) {
    try {
      const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + OPENAI_KEY },
        body: JSON.stringify({ model: 'gpt-4o-mini', max_tokens: max_tokens || 2000, stream: true, messages })
      });
      if (upstream.ok) {
        return new Response(upstream.body, {
          headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' }
        });
      }
    } catch {}
  }

  if (!DS_KEY) {
    return new Response(JSON.stringify({ error: 'All providers failed' }), {
      status: 500, headers: { 'Content-Type': 'application/json' }
    });
  }

  const upstream = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + DS_KEY },
    body: JSON.stringify({ model: 'deepseek-chat', max_tokens: max_tokens || 2000, stream: true, messages })
  });

  if (!upstream.ok) {
    const err = await upstream.json().catch(() => ({}));
    return new Response(JSON.stringify({ error: err.error?.message || 'API Error ' + upstream.status }), {
      status: upstream.status, headers: { 'Content-Type': 'application/json' }
    });
  }

  return new Response(upstream.body, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' }
  });
}

export const config = { path: '/.netlify/edge-functions/ai' };
