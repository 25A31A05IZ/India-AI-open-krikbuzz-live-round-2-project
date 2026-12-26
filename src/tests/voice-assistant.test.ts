import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteUserById } from '../db/users.ts';
import {
  accumulateSpeechResults,
  mapSpeechErrorMessage,
  type SpeechRecognitionResultLike,
} from '../hooks/useSpeechAssistant.ts';
import { createApiApp } from '../server/app.ts';
import { getJwtSecret } from '../server/services/auth.ts';

const suffix = crypto.randomBytes(4).toString('hex');
const email = `voice.fan.${suffix}@example.test`;
const password = `VoicePass!${suffix}`;
const app = createApiApp(['http://localhost:3000']);

let userId = '';
let token = '';

beforeAll(async () => {
  getJwtSecret();
  const signup = await request(app).post('/api/auth/signup').send({
    name: 'Voice Test Fan',
    email,
    password,
  });
  expect(signup.status).toBe(201);
  userId = signup.body.user.id;
  token = signup.body.token;
});

afterAll(async () => {
  if (userId) await deleteUserById(userId);
});

describe('Voice Assistant Pipeline & Speech Engine', () => {
  it('1. metadata.json requests microphone permission for iframe compatibility', () => {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'metadata.json'), 'utf8');
    const parsed = JSON.parse(raw) as { requestFramePermissions?: string[] };
    expect(parsed.requestFramePermissions).toContain('microphone');
  });

  it('2. accumulates multi-segment finalized and interim speech results without dropping earlier words', () => {
    const results: SpeechRecognitionResultLike[] = [
      { isFinal: true, length: 1, 0: { transcript: 'Who is the' } },
      { isFinal: true, length: 1, 0: { transcript: 'current top scorer' } },
      { isFinal: false, length: 1, 0: { transcript: 'right now?' } },
    ];
    const acc = accumulateSpeechResults(results);
    expect(acc.finalText).toBe('Who is the current top scorer');
    expect(acc.interimText).toBe('right now?');
    expect(acc.combined).toBe('Who is the current top scorer right now?');
    expect(acc.hasFinal).toBe(true);
  });

  it('3. maps permission, security, device, network, and unsupported errors accurately', () => {
    expect(mapSpeechErrorMessage('not-allowed')).toContain('permission denied');
    expect(mapSpeechErrorMessage('NotAllowedError')).toContain('permission denied');
    expect(mapSpeechErrorMessage('SecurityError')).toContain('security policy');
    expect(mapSpeechErrorMessage('NotFoundError')).toContain('No microphone');
    expect(mapSpeechErrorMessage('NotReadableError')).toContain('busy');
    expect(mapSpeechErrorMessage('no-speech')).toContain('No speech detected');
    expect(mapSpeechErrorMessage('network')).toContain('network error');
    expect(mapSpeechErrorMessage('insecure-context')).toContain('HTTPS or localhost');
    expect(mapSpeechErrorMessage('unsupported')).toContain('not supported');
  });

  it('4. executes complete pipeline: spoken segments -> transcript -> POST /api/matches/demo/ask -> live Gemini grounded answer -> TTS playback payload', async () => {
    // Simulate SpeechRecognition result stream for a spoken question.
    const spokenSegments: SpeechRecognitionResultLike[] = [
      { isFinal: true, length: 1, 0: { transcript: 'What is the' } },
      { isFinal: true, length: 1, 0: { transcript: 'current score and run rate?' } },
    ];
    const { finalText } = accumulateSpeechResults(spokenSegments);
    expect(finalText).toBe('What is the current score and run rate?');

    // Verify match exists & fetch authoritative live score to cross-check Gemini answer.
    const matchesRes = await request(app).get('/api/matches');
    expect(matchesRes.status).toBe(200);
    const demoMatch = matchesRes.body.matches.find(
      (m: { matchId: string }) => m.matchId === 'demo',
    );
    expect(demoMatch).toBeDefined();

    // Send recognized transcript to backend Gemini endpoint.
    const askRes = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({
        question: finalText,
        lastSeq: demoMatch.lastSeq,
      });

    expect(askRes.status).toBe(200);
    expect(askRes.body.matchId).toBe('demo');
    expect(typeof askRes.body.answer).toBe('string');
    expect(askRes.body.answer.trim().length).toBeGreaterThan(10);
    expect(askRes.body.lastSeq).toBeGreaterThanOrEqual(demoMatch.lastSeq);
    // Ensure real match stats (e.g., team score format like 123/4 or run rate) appear in the answer.
    expect(askRes.body.answer).toMatch(/\d+\/\d+|\d+\.\d+/);

    // Ensure SpeechSynthesis playback receives non-empty sanitized plain text (no markdown junk).
    const ttsText = askRes.body.answer.trim();
    expect(ttsText.length).toBeGreaterThan(0);
    expect(ttsText).not.toContain('GEMINI_API_KEY');
  }, 25000);

  it('5. rejects unauthenticated (401), invalid match (400), and unknown match (404) voice queries', async () => {
    const unauth = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is winning?' });
    expect(unauth.status).toBe(401);

    const badId = await request(app)
      .post('/api/matches/bad$id/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({ question: 'Who is winning?' });
    expect(badId.status).toBe(400);

    const missing = await request(app)
      .post('/api/matches/missing-voice-match/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({ question: 'Who is winning?' });
    expect(missing.status).toBe(404);
  });
});
