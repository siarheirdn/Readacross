# Readacross

A mini-browser that translates articles on any subject into the language you choose, marks the terms and explains them right in the text. It works through Claude Code or Codex and their subscriptions, no API key is needed.

## Download

Builds are on the [releases page](https://github.com/siarheirdn/Readacross/releases). They are not signed, so the system warns you on the first start.

- **Windows:** `Readacross.exe` is a single file, nothing to install. It unpacks for a few seconds on every start. If Windows shows a warning, press "More info", then "Run anyway".
- **macOS:** `Readacross-arm64.dmg` for Apple silicon, `Readacross-x64.dmg` for Intel. Drag the app to Applications. If macOS refuses to open it, run `xattr -dr com.apple.quarantine /Applications/Readacross.app`.
- **Linux:** make `Readacross.AppImage` executable and run it.

The computer needs Claude Code or Codex, signed in. The settings show whether they are ready.

## How to use

1. Paste the address of an article at the top, choose the language in the strip below and press "To translation". The article opens in the original.
2. Press "Translate the article". Until then nothing is sent to the model.
3. If the site needs signing in, open the page with Enter, sign in and press "To translation". If part of the page is selected (200 characters or more), only that part is taken.

- **Tabs.** Every page and article opens in its own tab. The first one, the home page, is pinned. Tabs come back on the next start.
- **Home page.** Articles, bookmarks, saved files, history and groups. One item can be in several groups: use the button or drag it.
- **Translation.** The first menu above an article changes the language, starts the translation again and opens the original page. Translations into different languages are kept side by side, and switching between them costs nothing. "Translate again" asks first, because it uses your subscription limit.
- **Side by side.** The original is on the left, the translation on the right. Point at a sentence and its pair lights up.
- **Terms** are coloured and underlined with dots. Point at a translated term to see the original. Click it and Google's AI search answers in the panel on the right: this does not use your subscription, and Google receives the term and the article title. The settings can switch explanations to the model from your subscription.
- **Dictionary.** Select a word to get an explanation, ask a question or remember how to write it. The dictionary is shared by all articles but separate for each target language.
- **What is not the article,** such as menus and comments, stays in the original with a "Translate" button.
- **Questions.** Select words or a passage to see the original and ask about it. Answers are kept with the article.
- **Explanations panel.** Google's answer and questions to the model are two tabs of one panel on the right, about the same place in the text. The "Explanations" button opens and closes it. Drag its edge to resize it, double-click the edge to reset. In a narrow window the panel lies over the text and closes on a click beside it.
- **Saving.** An article is saved as one HTML file with images and explanations, or as PDF. A web page is saved as MHTML or PDF.
- **Tokens.** The menu shows how many tokens each translation took, the home page shows the total for today, for 7 days and overall.

Shortcuts: Ctrl+T new tab, Ctrl+W close, Ctrl+Shift+T reopen, Ctrl+Tab next tab, Ctrl+L address, Ctrl+D bookmark, Ctrl+G add to a group, Ctrl+S save, Ctrl+P print, Ctrl+R reload, Ctrl+plus and Ctrl+minus zoom, F12 developer tools. On a Mac use Cmd instead of Ctrl.

## How a translation is made

1. The model reads the whole article once and writes a guide: the subject, what matters most, and how to write each term.
2. The article is translated in parts. Every part gets the same guide and the end of the previous part.
3. An editor pass compares each part with the original and corrects distortions and clumsy phrases. It can be switched off, which roughly halves the usage.

By default these steps use the mid-range model (Claude Sonnet, or the newest Sol in Codex), and questions use the cheapest one. The model, its thoroughness, the part size and the rules can be changed for each step in the settings.

## Interface languages

The interface starts in English. You can switch it to Spanish, French, Russian or your own file in the settings. To add a language, in the settings press "Save a template", translate the values, fill in `_name` (the language name) and `_code` (for example `de`), then press "Add a language from a file". Keep words in braces, such as `{n}`, as they are. Missing lines are shown in English.

## Development

Node.js 22.12 or newer is needed.

    npm install
    npm start          run from source
    npm test           run the tests
    npm run dist       build for the current system
    npm run smoke      start the build and check that it opens

- `src/prompts.js`: instructions for the model. The rules that users can edit are in `locales/`, keys `model.*`.
- `src/agent.js`: runs Claude Code and Codex. `src/translate.js`: translates in parts. `src/api.js`: explanations and questions.
- `src/browser.js`: window, tabs, menu, saving and printing. `src/library.js`: groups, bookmarks, files, history.
- `ui/`: the pages of the program. `ui/readability.js` is Mozilla Readability 0.6.0 (Apache 2.0).
- `locales/`: interface languages. `src/languages.js`: target languages.

Every push to `main` is tested and built for Windows, macOS and Linux. To make a release, set the version in `package.json`, commit, then push a tag with the same number:

    git tag v0.16.0
    git push origin v0.16.0

GitHub builds the program and prepares a draft release with the files. Check it and press "Publish release".

## Where the data is

- Windows: `%APPDATA%\Readacross`
- macOS: `~/Library/Application Support/Readacross`
- Linux: `~/.config/Readacross`

The program used to be called Conclusion AI. On the first start its data is copied here, the old folder is left alone.

## Security

- There is no local server and no open ports.
- Web sites open in a separate session and have no access to the program.
- The model cannot run commands or read files. For term explanations it may only search the web. Links are shown if the search returned them or, when the program does not report that, if the page really opens.
- `ANTHROPIC_*`, `CLAUDE_CODE_USE_*`, `OPENAI_*` and `CODEX_API_KEY` are removed from the environment, so that you do not pay for an API or a cloud by accident.
