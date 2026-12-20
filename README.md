# Portfolio

My up to date personal site.

## Article narration

Article audio is pre-generated into `public/audio/<slug>.mp3` with the local Kokoro neural TTS model. After adding or editing an article, regenerate the changed files:

```sh
npm run generate:audio
```

Pass `--force` to regenerate every article, or `--only <slug>` to regenerate one. `ffmpeg` must be on PATH to encode the final MP3.
