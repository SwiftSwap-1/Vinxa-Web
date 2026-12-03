# Vinxa Live

**Vinxa Live** is a web-based live meeting capture and meeting intelligence workspace. It captures conversations from browser meeting tabs or local microphones, transcribes speech in real time, tracks speakers, and produces structured summaries, decisions, and action items.

## Key Features

- **Dual Audio Capture Modes**
  - **Browser Tab Audio:** Capture audio-only streams from Google Meet, Zoom Web, or Microsoft Teams Web tabs with explicit participant consent confirmation.
  - **Microphone Capture:** Record in-person meetings, interviews, and discussions with selectable audio input devices and an in-app microphone level test.
- **Unified Live Meeting Studio**
  - Real-time frequency waveform and live audio activity monitoring.
  - Low-latency WebSocket audio streaming with bounded reconnect recovery and pause, resume, and mute controls.
  - Live transcript stream with interim speech previews, inline speaker renaming (single turn or entire session), manual timestamped notes, and **Highlight Moment** bookmarking.
  - Real-time intelligence sidebar tracking emerging topics, key points, decisions, open questions, and action items.
- **Post-Meeting Intelligence & Review**
  - Grounded executive summaries, key discussion points, numbered decisions, unresolved questions, and action items with explicit uncertainty indicators.
  - Chronological and speaker-wise transcript views, highlighted-moment filtering, and transcript-grounded Q&A.
  - Cross-meeting Q&A ("Ask Meetings") that cites matching meeting titles and dates.
- **Search, Sharing & Exports**
  - Keyword search across meeting titles, summaries, topics, decisions, action items, and transcripts with matching timestamps and excerpts.
  - Revocable read-only share links (`/shared/:token`) for sharing notes safely.
  - Export meeting notes to **PDF**, **Markdown**, or full workspace **JSON** backup, plus permanent individual or bulk deletion.

## Local Development

### Prerequisites

- Node.js 20+

### Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Configure server secrets (see `.env.example` for optional overrides):
   - `GEMINI_API_KEY` (required on the server for speech-to-text transcription, summaries, and meeting Q&A)
   - Firebase Web client configuration (`vinxa-web`) is initialized in `src/lib/firebase.ts` and can optionally be overridden via `VITE_FIREBASE_*` environment variables.
3. Deploy Firestore rules, composite indexes, and Storage rules (`firestore.rules`, `firestore.indexes.json`, `storage.rules`) to your Firebase project.
4. Start the development server:
   ```bash
   npm run dev
   ```
5. Build for production:
   ```bash
   npm run build
   npm start
   ```

