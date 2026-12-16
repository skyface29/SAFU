# Arktika 20.30 (181) private iPhone QA

Build overlay for the pinned 20.29 app source f939c6172114f8d0b6bc304bae093cbb56aee311. Earlier overlays, archives and public release stay unchanged. `--verify` executes every historical suite before altering the app tree, then checks the 20.30 branch. `--assemble-only` produces the identical source tree without tests.

```bash
bash ios-release/20.30/prepare.sh /private/fresh-output --verify
bash ios-release/20.30/prepare.sh /private/second-output --assemble-only
```

The device CI builds only the standalone unsigned IPA. A separate simulator job tests the native UIWindow ownership, SwiftUI WebView attachment, actual WebKit callback and the active-card gate and same-key privacy uncover using local synthetic responses. It has no screenshot, theme, account, network login or access to personal Keychain. Native SDK typechecking, extraction/fixtures and a successful simulator run are reported separately. A physical iPhone, Face ID, Apple «Пароли» suggestions and actual sign-in are not covered by this fixture.

On a signed iPhone copy: open «Профиль» → «Пароли и вход» → «Автозаполнение сайтов». Confirm Face ID or the iPhone passcode. Enable only the site you choose. The saved per-site credential stays on the device. Check Sakai, student mail and official «Личный кабинет» at its actual login page, then try the same with a different card active, background app, existing logged-in session, filled password field and the setting off. App never submits on your behalf. The directory's other links may use system «Пароли» when iPhone and the site offer it.
