import { handleGeminiEgress } from './egress';

interface Env {
  GEMINI_API_KEY?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const key = typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY : '';
    return handleGeminiEgress(request, key);
  },
};
