---
name: Therapy companion pivot
description: Solence is moving from AI conversation to a companion for real therapy sessions.
---

The user is pivoting Solence to a therapy companion (capture, understand, revisit real therapy sessions). The text and voice AI conversation is hidden "for now" behind a feature flag; keep its code, APIs and data. This supersedes making realtime voice the default.

**Why:** User's explicit pivot, with a product brief in attached_assets (Solence Therapy Companion MVP).

**How to apply:** The brief requires an implementation plan, database changes, affected components and limitations before development. Don't add new entry points to the old conversation. Server routes stay live because installed store builds still call them.

Recordings are deliberately not kept on the server: audio is deleted after transcription, so no file storage service is used. Speaker separation needs a diarization model the user's OpenAI project has not enabled; transcription falls back to unlabeled text.
