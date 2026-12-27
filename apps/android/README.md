# Knowledge for Android

The development app supports email sign-in, library browsing, topic expansion, concept search and reading. It uses Jetpack Compose, Material 3 Expressive and Navigation 3. Wide windows pair the library with a subject, then the topic list with a concept. System Back returns to the preceding view.

## Local preview

1. Open `apps/android` in Android Studio with the Android 37.1 SDK installed. Use a disposable emulator with API level 26 or higher.
2. Run an isolated [Knowledge API](../api/README.md) with Node.js 24 and PostgreSQL. Set the API origin to `http://127.0.0.1:18181` and use a verified synthetic student account. Only the debug variant is enabled. Its network policy allows cleartext solely on loopback.
3. Choose that emulator's serial from `adb devices` and run `adb -s SERIAL reverse tcp:18181 tcp:18181`. Run the app from Android Studio. To check compilation and lint separately from the emulator, use `./gradlew :app:build` from this directory.
4. Sign in, open a subject, expand a topic and choose a concept. Search also matches aliases and topic paths. Sign out from the library account menu and remove the forwarding rule with `adb -s SERIAL reverse --remove tcp:18181` when done.

The app revalidates the signed-in user on foreground refresh. It stores the server session in app-private storage encrypted with an Android Keystore key. Passwords are never saved in the app's state bundle. Topic expansion is remembered by account and subject. There is no offline copy of the library.

## Assets

[Google Sans Flex](https://github.com/google/fonts/tree/main/ofl/googlesansflex) is bundled under the [SIL Open Font License](app/src/main/assets/licenses/google-sans-flex.txt). The [Material Symbols](https://github.com/google/material-design-icons/tree/master/symbols/android) vector drawables use the [Apache License 2.0](app/src/main/assets/licenses/material-symbols.txt). Compose supplies their tint.
