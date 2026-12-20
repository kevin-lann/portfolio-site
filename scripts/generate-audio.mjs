#!/usr/bin/env node
// Generate narration audio for portfolio entries with the local Kokoro TTS model.
//
// Requires ffmpeg on PATH to encode the final MP3.
//
// Usage:
//   node scripts/generate-audio.mjs [--force] [--only <slug>] [--voice <name>]
//
// Output:
//   public/audio/<entry-slug>.mp3

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KokoroTTS } from 'kokoro-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTENT_DIR = path.join(ROOT, 'src', 'content', 'portfolio');
const OUTPUT_DIR = path.join(ROOT, 'public', 'audio');
const HASH_FILE = path.join(ROOT, 'scripts', 'narration-hashes.json');
const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const DEFAULT_VOICE = 'am_fenrir';
const DEFAULT_DTYPE = 'q8';
const MAX_CHUNK_CHARS = 300;
const SILENCE_SECONDS = 0.12;

function parseArgs(argv) {
  const args = { force: false, only: [], voice: DEFAULT_VOICE, dtype: DEFAULT_DTYPE };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === '--force') args.force = true;
    else if (value === '--only') args.only.push(...String(argv[++i] || '').split(',').filter(Boolean));
    else if (value === '--voice') args.voice = argv[++i] || DEFAULT_VOICE;
    else if (value === '--dtype') args.dtype = argv[++i] || DEFAULT_DTYPE;
    else if (value === '--help' || value === '-h') {
      console.log('Usage: node scripts/generate-audio.mjs [--force] [--only <slug>] [--voice <name>] [--dtype <dtype>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${value}`);
    }
  }
  return args;
}

function parseFrontmatter(source) {
  const match = source.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) return [{}, source];
  const [, rawFrontmatter, body] = match;
  const frontmatter = {};
  for (const line of rawFrontmatter.split(/\r?\n/)) {
    const keyMatch = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!keyMatch) continue;
    frontmatter[keyMatch[1]] = keyMatch[2].trim().replace(/^["']|["']$/g, '');
  }
  return [frontmatter, body];
}

function markdownToNarration(body) {
  let text = body;

  // Skip code blocks completely, matching the reader's narration extraction.
  text = text.replace(/```[\s\S]*?```/g, '\n\n');
  text = text.replace(/~~~[\s\S]*?~~~/g, '\n\n');

  // Images are not narrated. Links read their label.
  text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

  // Strip raw HTML tags while keeping visible text.
  text = text.replace(/<[^>]+>/g, ' ');

  const lines = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) {
      lines.push('');
      continue;
    }
    if (/^\|?[\s:|-]+\|?$/.test(line) || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) continue;

    line = line.replace(/^#{1,6}\s+/, '');
    line = line.replace(/^>\s?/, '');
    line = line.replace(/^[-*+]\s+/, '');
    line = line.replace(/^\d+[.)]\s+/, '');
    line = line.replace(/\|/g, ' ');
    line = line.replace(/[*_`~]/g, '');
    line = line.replace(/\s+/g, ' ').trim();
    if (!line) continue;

    if (/^\s*#{1,6}\s+/.test(rawLine) && !/[.!?:]$/.test(line)) line += '.';
    else if (!/[.!?:,;)]$/.test(line)) line += '.';

    lines.push(line);
  }

  const paragraphs = [];
  let current = [];
  for (const line of lines) {
    if (!line) {
      if (current.length) {
        paragraphs.push(current.join(' '));
        current = [];
      }
      continue;
    }
    current.push(line);
  }
  if (current.length) paragraphs.push(current.join(' '));

  return paragraphs.join('\n\n').trim();
}

function buildNarration(source) {
  const [frontmatter, body] = parseFrontmatter(source);
  const parts = [];
  const title = (frontmatter.title || '').trim();
  if (title) parts.push(/[.!?]$/.test(title) ? title : `${title}.`);
  const narration = markdownToNarration(body);
  if (narration) parts.push(narration);
  return parts.join('\n\n');
}

function splitNarration(text, maxChars = MAX_CHUNK_CHARS) {
  const chunks = [];
  let current = '';

  for (const paragraph of text.split(/\n\s*\n/)) {
    const cleanParagraph = paragraph.replace(/\s+/g, ' ').trim();
    if (!cleanParagraph) continue;

    const sentences = cleanParagraph.split(/(?<=[.!?])\s+/);
    for (const rawSentence of sentences) {
      const sentence = rawSentence.trim();
      if (!sentence) continue;
      const candidate = current ? `${current} ${sentence}` : sentence;
      if (candidate.length <= maxChars) {
        current = candidate;
        continue;
      }
      if (current) chunks.push(current);
      if (sentence.length <= maxChars) {
        current = sentence;
      } else {
        let piece = '';
        for (const word of sentence.split(/\s+/)) {
          const next = piece ? `${piece} ${word}` : word;
          if (next.length > maxChars && piece) {
            chunks.push(piece);
            piece = word;
          } else {
            piece = next;
          }
        }
        current = piece;
      }
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

function writeWav(filePath, samples, sampleRate) {
  const dataLength = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataLength);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataLength, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataLength, 40);

  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped < 0 ? clamped * 32768 : clamped * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buffer);
}

function encodeMp3(wavPath, mp3TempPath, mp3Path) {
  const result = spawnSync(
    'ffmpeg',
    ['-y', '-v', 'error', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', '64k', '-ar', '24000', '-ac', '1', mp3TempPath],
    { stdio: 'inherit' }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`ffmpeg exited with status ${result.status}`);
  fs.renameSync(mp3TempPath, mp3Path);
}

async function generateArticle(tts, text, outputPath, voice) {
  const chunks = splitNarration(text);
  const parts = [];
  let sampleRate = 24000;

  for (let i = 0; i < chunks.length; i += 1) {
    const audio = await tts.generate(chunks[i], { voice });
    const samples = audio.audio instanceof Float32Array ? audio.audio : new Float32Array(audio.audio);
    sampleRate = audio.sampling_rate || sampleRate;
    parts.push(samples);
    if (i < chunks.length - 1) {
      parts.push(new Float32Array(Math.round(sampleRate * SILENCE_SECONDS)));
    }
    process.stdout.write(`\r  chunk ${i + 1}/${chunks.length}   `);
  }
  process.stdout.write('\n');

  const totalLength = parts.reduce((sum, part) => sum + part.length, 0);
  const combined = new Float32Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.length;
  }

  const wavTempPath = `${outputPath}.tmp.wav`;
  const mp3TempPath = `${outputPath}.tmp.mp3`;
  try {
    writeWav(wavTempPath, combined, sampleRate);
    encodeMp3(wavTempPath, mp3TempPath, outputPath);
  } finally {
    fs.rmSync(wavTempPath, { force: true });
    fs.rmSync(mp3TempPath, { force: true });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  let hashes = {};
  if (fs.existsSync(HASH_FILE)) {
    try {
      hashes = JSON.parse(fs.readFileSync(HASH_FILE, 'utf8'));
    } catch {
      hashes = {};
    }
  }

  const files = fs
    .readdirSync(CONTENT_DIR)
    .filter((name) => name.endsWith('.md'))
    .sort();

  const pending = [];
  for (const file of files) {
    const slug = file.replace(/\.md$/, '');
    if (args.only.length && !args.only.includes(slug)) continue;

    const source = fs.readFileSync(path.join(CONTENT_DIR, file), 'utf8');
    const text = buildNarration(source);
    if (!text) {
      console.log(`skip ${slug}: no narration text`);
      continue;
    }

    const digest = createHash('sha256').update(`${args.voice}|${args.dtype}|${text}`).digest('hex');
    const outputPath = path.join(OUTPUT_DIR, `${slug}.mp3`);
    if (!args.force && fs.existsSync(outputPath) && hashes[slug] === digest) {
      console.log(`up to date ${slug}`);
      continue;
    }

    pending.push({ slug, text, digest, outputPath });
  }

  if (!pending.length) return;

  console.log(`loading Kokoro model (${args.dtype})...`);
  const tts = await KokoroTTS.from_pretrained(MODEL_ID, { dtype: args.dtype, device: 'cpu' });

  for (const { slug, text, digest, outputPath } of pending) {
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    console.log(`generating ${slug} (${wordCount} words, voice ${args.voice})...`);
    await generateArticle(tts, text, outputPath, args.voice);
    try {
      hashes = { ...JSON.parse(fs.readFileSync(HASH_FILE, 'utf8')), [slug]: digest };
    } catch {
      hashes = { ...hashes, [slug]: digest };
    }
    fs.writeFileSync(HASH_FILE, `${JSON.stringify(hashes, null, 2)}\n`);
    console.log(`saved public/audio/${slug}.mp3 (${(fs.statSync(outputPath).size / 1024).toFixed(0)} KB)`);
  }
}

await main();
