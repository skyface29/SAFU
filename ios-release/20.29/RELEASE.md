# Arktika 20.29 (180), private iPhone QA

Build from the verified 20.28 overlay plus the exact splash and version changes below. The technical 20.28 base corrects the Swift callback selectors to match the real Apple WebKit SDK; user-facing authentication and schedule behavior remain unchanged.

```bash
bash ios-release/20.29/prepare.sh /path/to/empty/output --verify
bash ios-release/20.29/prepare.sh /path/to/another/empty/output --assemble-only
```

Compare the two materialized app trees before Xcode. Previous tests execute before the splash patch; the launch checks execute after. Before Xcode fetches packages, check the exact WebKit callback and isolated-world methods against iPhoneOS with `python3 ios-release/20.28/test-ios-webkit-sdk.py <materialized-app>`.

On a signed iPhone copy, force-close and open 3–5 times. Snowflake and text finish once before the overlay fades; bringing the already-running app to the foreground should not replay. Test with «Уменьшение движения» on: nothing should delay opening just to animate. The watchdog is for interruptions only and does not bypass locked storage. Local tests verify readiness timing and animation configuration, not actual iPhone frames.

Other checks and opt-in instructions: [release 20.28](../20.28/RELEASE.md). The QA IPA is unsigned and must be signed before installation; never post plaintext to a public release or workflow artifact.
