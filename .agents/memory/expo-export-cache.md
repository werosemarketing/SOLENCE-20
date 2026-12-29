---
name: Release exports can poison the dev preview
description: Running a production expo export with the live domain leaves it cached in Metro, so the dev app calls production.
---

After a verification `expo export` with the production `EXPO_PUBLIC_DOMAIN`, the dev server can keep serving bundles pointing at the live site.

**Why:** A browser test found dev sign-up calling the production domain after a release export; clearing the Metro cache and restarting fixed it.

**How to apply:** Use `--clear` or remove `/tmp/metro-cache` after release exports, restart the frontend, and check the domain in the dev bundle. For signed-in browser tests, the private preview blocks cross-port API calls; test a same-origin web build on port 5000.
