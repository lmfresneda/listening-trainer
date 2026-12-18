# Listening Trainer

A browser extension for practising English listening with YouTube videos, dictation style: listen to a short chunk without captions, type what you hear, and check it against the captions.

It works in Chrome, Brave and other Chromium browsers. It has no backend, no account and no build step.

## How it works

1. Open a YouTube video and click the extension icon. A panel opens next to the video and the captions are hidden.
2. Play the video. It stops by itself after about 5 seconds, at a gap between two words.
3. Type what you heard and press Enter. The extension compares your text with the captions for that chunk: wrong words are struck through, missing words are highlighted, and near misses (typos) are highlighted in amber. The chunk is replayed with captions visible.
4. Press Enter again to save the line. Saved lines show their accuracy and can be switched between the corrected view and the clean text.
5. Click "Review" to replay everything you have worked on, with the current line highlighted.
6. Click "Share" to get a summary card as an image, ready to download or copy. Switch between "Last session" (the last day you worked on the video) and "Whole video" (everything you saved for it). If you used both modes, you can also get a card for dictation only or meaning only.

The gear icon opens the settings: chunk length, skip step, how many chunks the list shows, whether to keep playing after saving, and what the score forgives (repeated words, contractions and your own list of filler words).

### Meaning mode

Next to the text box you can switch from "Dictation" to "Meaning". Instead of typing the English word by word, you write what you understood in your own language, and an AI checks whether you got the meaning: it gives a score from 0 to 100 and a short note about what you missed. "What is happening out there in the world" answered with "qué está pasando ahí fuera" counts as understood.

This mode uses your own AI account. In the settings, pick a provider (OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, a local Ollama, or any other OpenAI-compatible endpoint), paste your API key, choose a model from the list the provider returns and select your language. Use "Test" to check it works. You pay your provider for the usage, which is a few hundred tokens per chunk.

Sessions are saved per video in the browser, so you can come back to a video and continue where you left off.

### Keyboard shortcuts

All of them work while typing in the panel.

| Key | Action |
| --- | --- |
| Enter | Check the chunk, then save it |
| Esc | Go back to editing, or stop the review |
| Tab | Play / pause |
| Shift+Tab | Replay the chunk |
| Ctrl+J / Ctrl+L | Back / forward 2 seconds |

### What counts as correct

The comparison ignores case and punctuation, and treats these as the same:

- Contractions and their long forms: `we're` and `we are`, `don't` and `do not`, `it's` and `it is` or `it has`.
- Informal forms: `wanna` and `want to`, `gonna` and `going to`, `gotta` and `got to`, `kinda` and `kind of`.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` (or `brave://extensions`) and turn on "Developer mode".
3. Click "Load unpacked" and select the repository folder.
4. Reload any YouTube tab that was already open.

## Limitations

- English only. The practised language and the interface are both fixed to English.
- The video needs English captions. Without them, your text is saved as typed, with no correction.
- Auto-generated captions contain mistakes, so some "errors" will be the captions' fault. Saved lines can be edited in the clean view.
- Chunks end cleanly between words only with auto-generated captions, which carry per-word timings. Author captions only have per-line timings, so the cut is estimated.
- The extension reads the caption files that the YouTube player downloads. This depends on YouTube internals and may break when YouTube changes them.

## Privacy

In dictation mode everything stays in your browser and nothing is sent anywhere.

Meaning mode is the only thing that leaves it: for each chunk you check, the captions of that chunk, a few seconds of captions around it and your answer are sent to the AI provider you configured, with your API key. The key is stored unencrypted in the extension's local storage on your computer and is sent only to that provider.

The extension runs only on `youtube.com`. It requests the `storage` permission and access to the API hosts of the supported providers (OpenAI, Anthropic, OpenRouter, Google, Groq, Mistral and `localhost`), which it uses only for meaning mode. Other OpenAI-compatible hosts work if they accept requests from browser extensions.

## License

MIT. See [LICENSE](LICENSE).
