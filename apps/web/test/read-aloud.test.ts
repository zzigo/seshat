import assert from 'node:assert/strict';
import test from 'node:test';
import { boundedReaderCaptionCenter, narrationCharacterCount, normalizeReaderLanguage, readAloud, readingSentenceIndexForQuote, renderedTimeForSourceOffset, splitReadingSentences, steppedReaderRate, visibleChapterLabelIndexes } from '../src/scripts/read-aloud';
import { phonemizeSpanish } from '../src/scripts/spanish-phonemizer';
import { billableCharacterCount, chirpMonth, chirpVoicesForLanguage, nextChirpRenewal } from '../src/lib/chirp';
import { chirpAccessAllowed } from '../src/lib/chirp-access';
import { browserSpeech, browserSpeechChunks, normalizeBrowserSpeechText, SpeechNotAllowedError } from '../src/scripts/browser-speech';

test('segments reading text while preserving annotation offsets', () => {
  const source = '# Uno\n\nPrimera frase. Segunda frase con [enlace](https://example.test).';
  const sentences = splitReadingSentences(source, 'es');
  assert.equal(sentences.at(-2)?.text, 'Primera frase.');
  assert.equal(sentences.at(-1)?.text, 'Segunda frase con enlace.');
  assert.equal(source.slice(sentences.at(-1)!.start, sentences.at(-1)!.end).trim(), 'Segunda frase con [enlace](https://example.test).');
});

test('normalizes catalog and BCP-47 language values for voice selection', () => {
  assert.equal(normalizeReaderLanguage('spa'), 'es');
  assert.equal(normalizeReaderLanguage('Spanish'), 'es');
  assert.equal(normalizeReaderLanguage('es-ES'), 'es');
  assert.equal(normalizeReaderLanguage('eng'), 'en');
  assert.equal(normalizeReaderLanguage('en_GB'), 'en');
  assert.equal(normalizeReaderLanguage('Norwegian'), 'nb');
  assert.equal(normalizeReaderLanguage('no-NO'), 'nb');
});

test('Google Chirp exposes the configured voices for every reader language', () => {
  for (const [language, locale] of [['es','es-ES'],['de','de-DE'],['nb','nb-NO'],['fr','fr-FR'],['it','it-IT']] as const) {
    const voices=chirpVoicesForLanguage(language);
    assert.equal(voices.length,7);
    assert.ok(voices.every((voice)=>voice.id.startsWith(`${locale}-Chirp3-HD-`)));
  }
});

test('phonemizes Spanish text for Kokoro', async () => {
  assert.match(await phonemizeSpanish('Hola mundo.'), /ˈola/);
});

test('counts Chirp usage by Unicode characters and renews on the next UTC month', () => {
  assert.equal(billableCharacterCount('voz 🎼'), 5);
  assert.equal(chirpMonth(new Date('2026-12-31T23:59:59Z')), '2026-12');
  assert.equal(nextChirpRenewal(new Date('2026-12-31T23:59:59Z')), '2027-01-01T00:00:00.000Z');
  assert.equal(narrationCharacterCount('Primera frase. Segunda frase.', 'es'), 29);
});

test('steps reader speed by quarters within safe playback bounds', () => {
  assert.equal(steppedReaderRate(1,.25),1.25);
  assert.equal(steppedReaderRate(.5,-.25),.5);
  assert.equal(steppedReaderRate(2,.25),2.25);
  assert.equal(steppedReaderRate(3,.25),3);
});

test('keeps a moved reading toolbar fully inside its reader surface', () => {
  assert.deepEqual(boundedReaderCaptionCenter(-100,900,1000,700,600,70),{x:306,y:659});
  assert.deepEqual(boundedReaderCaptionCenter(500,350,1000,700,600,70),{x:500,y:350});
  assert.deepEqual(boundedReaderCaptionCenter(40,40,300,50,600,70),{x:150,y:25});
});

test('samples chapter labels across the full timeline', () => {
  assert.deepEqual(visibleChapterLabelIndexes(4,5),[0,1,2,3]);
  assert.deepEqual(visibleChapterLabelIndexes(20,5),[0,5,10,14,19]);
  assert.deepEqual(visibleChapterLabelIndexes(20,1),[0]);
});

test('maps selected source text onto an exact rendered narration segment', () => {
  const segments=[
    {index:0,url:'a',sizeBytes:1,startOffset:0,endOffset:100},
    {index:1,url:'b',sizeBytes:1,startOffset:100,endOffset:300},
  ];
  assert.equal(renderedTimeForSourceOffset(segments,[10,40],300,200),30);
  assert.equal(renderedTimeForSourceOffset(segments.map((segment)=>({...segment,startOffset:null,endOffset:null})),[10,40],300,150),25);
});

test('maps an EPUB play-from-here quote only within its source section', () => {
  const sentences=[
    {text:'The recurring sentence appears in chapter one.',start:0,end:46},
    {text:'A bridge into the second chapter.',start:48,end:82},
    {text:'The recurring sentence appears in chapter two.',start:84,end:130},
  ];
  assert.equal(readingSentenceIndexForQuote(sentences,{quote:'The recurring sentence appears in chapter two.',sectionStart:48,sectionEnd:130}),2);
  assert.equal(readingSentenceIndexForQuote(sentences,{quote:'not present',sectionStart:48,sectionEnd:130}),-1);
});

test('restricts Chirp to the configured server allowlist', () => {
  const previous=process.env.GOOGLE_TTS_ALLOWED_EMAILS;process.env.GOOGLE_TTS_ALLOWED_EMAILS='reader@example.test, ADMIN@MUSIKI.ORG.AR';
  try{assert.equal(chirpAccessAllowed('reader@example.test'),true);assert.equal(chirpAccessAllowed('admin@musiki.org.ar'),true);assert.equal(chirpAccessAllowed('other@example.test'),false);}
  finally{if(previous===undefined)delete process.env.GOOGLE_TTS_ALLOWED_EMAILS;else process.env.GOOGLE_TTS_ALLOWED_EMAILS=previous;}
});

test('sanitizes invisible document controls before browser speech', () => {
  assert.equal(normalizeBrowserSpeechText('Texto\u0000 con\u00ad controles\u202E.'),'Texto con controles.');
});

test('omits page references, ISBNs, and long identifiers but preserves years', () => {
  assert.equal(normalizeBrowserSpeechText('Publicado en 2024, página 123. ISBN 978-3-16-148410-0. Código 123456789.'),'Publicado en 2024, . . Código .');
});

test('removes repeated running headers and isolated folios from reading text', () => {
  const source='REVISTA MUSICAL\n1\nPrimera frase.\nREVISTA MUSICAL\n2\nSegunda frase.\nREVISTA MUSICAL\n3\nTercera frase.';
  const text=splitReadingSentences(source,'es').map((sentence)=>sentence.text).join(' ');
  assert.doesNotMatch(text,/REVISTA MUSICAL|(?:^|\s)[123](?:\s|$)/);assert.match(text,/Primera frase/);assert.match(text,/Tercera frase/);
});

test('breaks long document sentences into Microsoft-safe utterances', () => {
  const chunks=browserSpeechChunks(`${'palabra '.repeat(70)}Final.`,260);
  assert.ok(chunks.length>1);assert.ok(chunks.every((chunk)=>chunk.length<=260));assert.equal(chunks.join(' ').split(/\s+/).length,71);
});

const withMockBrowserSpeech = async (
  speakImpl: (utterance: any, synthesis: any) => void,
  run: () => Promise<void>,
) => {
  const g = globalThis as any;
  const prevWindow = g.window;
  const prevSpeechSynthesis = g.speechSynthesis;
  const prevUtterance = g.SpeechSynthesisUtterance;
  class MockUtterance {
    text: string;
    voice: any = null;
    lang = '';
    rate = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    onboundary: ((event: any) => void) | null = null;
    constructor(text: string) { this.text = text; }
  }
  const synthesis = {
    pending: false,
    speaking: false,
    paused: false,
    resume() {},
    cancel() {},
    getVoices() { return []; },
    speak(utterance: any) { speakImpl(utterance, synthesis); },
  };
  g.window = { setTimeout, clearTimeout, setInterval, clearInterval };
  g.speechSynthesis = synthesis;
  g.SpeechSynthesisUtterance = MockUtterance;
  try {
    await run();
  } finally {
    g.window = prevWindow;
    g.speechSynthesis = prevSpeechSynthesis;
    g.SpeechSynthesisUtterance = prevUtterance;
  }
};

test('rejects browser speech on not-allowed and synthesis errors while resolving canceled/interrupted', async () => {
  const fakeVoice = { name: 'Test Voice', lang: 'es-ES' } as SpeechSynthesisVoice;

  await withMockBrowserSpeech((utterance) => {
    queueMicrotask(() => utterance.onerror?.({ error: 'not-allowed' }));
  }, async () => {
    await assert.rejects(
      () => browserSpeech.speak({ text: 'Hola mundo.', voice: fakeVoice, language: 'es', rate: 1, isCurrent: () => true }),
      (error: unknown) => error instanceof SpeechNotAllowedError && error.code === 'not-allowed',
    );
  });

  await withMockBrowserSpeech(() => {
    const err = new Error('Requires user gesture');
    err.name = 'NotAllowedError';
    throw err;
  }, async () => {
    await assert.rejects(
      () => browserSpeech.speak({ text: 'Hola mundo.', voice: fakeVoice, language: 'es', rate: 1, isCurrent: () => true }),
      (error: unknown) => error instanceof SpeechNotAllowedError,
    );
  });

  await withMockBrowserSpeech((utterance) => {
    queueMicrotask(() => utterance.onerror?.({ error: 'synthesis-failed' }));
  }, async () => {
    await assert.rejects(
      () => browserSpeech.speak({ text: 'Hola mundo.', voice: fakeVoice, language: 'es', rate: 1, isCurrent: () => true }),
      /synthesis-failed/,
    );
  });

  for (const benign of ['canceled', 'interrupted'] as const) {
    await withMockBrowserSpeech((utterance) => {
      queueMicrotask(() => utterance.onerror?.({ error: benign }));
    }, async () => {
      await browserSpeech.speak({ text: 'Hola mundo.', voice: fakeVoice, language: 'es', rate: 1, isCurrent: () => true });
    });
  }
});

test('bounds suspended AudioContext resume waits instead of hanging playback startup', async () => {
  const g = globalThis as any;
  const prevWindow = g.window;
  const prevAudioContext = readAloud.audioContext;
  g.window = { setTimeout, clearTimeout, setInterval, clearInterval };
  readAloud.audioContext = {
    state: 'suspended',
    resume: () => new Promise<void>(() => {}),
  } as unknown as AudioContext;
  try {
    const startedAt = Date.now();
    const running = await readAloud.ensureAudioContextRunning(25);
    assert.equal(running, false);
    assert.ok(Date.now() - startedAt < 500);
  } finally {
    readAloud.audioContext = prevAudioContext;
    g.window = prevWindow;
  }
});
