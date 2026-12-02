---
name: Live voice experiment
description: Scope and validation rules for the native conversational voice trial.
---

Realtime should be the default and only voice experience in production, with 2 free minutes per user per day and more access in the existing Unlimited subscription. Do not create a new subscription tier or offer the old standard voice as a separate option or quota fallback.

**Why:** After choosing the existing Unlimited plan, the user requested a little free access each day, clarified that realtime "should be the default and only," and selected 2 minutes daily.

**How to apply:** Enforce daily free usage and subscription access on the server; never trust client entitlement or usage claims. Keep provider credentials on the backend, retain Solence's identity and crisis boundaries, and preserve bounded call duration and rate limits. When free usage runs out, show the limit and upgrade option instead of switching voice models. This product decision is not permission to publish or submit builds automatically.

Free time resets 24 hours after the last free voice use, not at midnight or 24 hours after the first call. Unused seconds remain available before the reset; using them moves the reset later.

**Why:** The user explicitly requested storing the last-used time and confirmed "Yes, after last use" when choosing the 24-hour reset rule.

**How to apply:** Use persisted server timestamps across devices. Failed connections must neither spend time nor postpone the reset. Keep Unlimited access unaffected.

Successful ephemeral credential creation does not establish access to the requested realtime model.

**Why:** Credential creation returned success while actual WebRTC call creation rejected the same model with an access error.

**How to apply:** Verify actual call initialization and the server observer connection before claiming realtime is operational. A no-media handshake can validate setup without transmitting a person's microphone audio; always end the test call.

Use the documented short-lived-token flow for this experiment, keeping the token on the backend as well as the standard API credential.

**Why:** After realtime appeared in both keys' allowed model lists, direct multipart call creation still returned a model-access error. Authorizing the session first, then exchanging plain SDP using its short-lived credential, successfully established both the call and transcript observer. The error was not sufficient evidence that the user's model setting was wrong.

**How to apply:** Preserve the working authorization-plus-SDP sequence. Distinguish authorization failures from connection failures in diagnostics, and confirm the actual exchange before asking the user to change keys or permissions again.

Live voice must stay in the app-selected language throughout a call, rather than switching automatically when speech is ambiguous.

**Why:** The user reported a call that started normally in English and then unexpectedly spoke French, and asked for reliable understanding without language switching. A transcription language hint alone does not constrain the realtime model's spoken replies. The user confirmed that the explicit session-language policy fixed the switching.

**How to apply:** Apply a session-wide spoken-language policy as well as recognition hints. It must take precedence over language mirroring and old conversation examples. Unclear speech should elicit a clarification in the selected language, not guesses or an automatic language change; preserve the user's Spanish preference when selected.
