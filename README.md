# Readacross

**Read long, difficult articles in your own language, and understand them.**

![The original on the left, the translation on the right, Google's explanation of a term beside them](docs/side-by-side.webp)

## In one minute

You found a long article on a subject that matters to you. It is in a foreign language and full of terms.

A page translator gives you the words. But "noisy neighbor" can come out as a complaint about the flat next door, the same term can be written in three ways, and what it means is still for you to find out in another tab.

Readacross works like a human translator. **It reads the whole article first**, works out what it is about and decides how to write each term. Then it translates part by part with those notes at hand, and an editor pass compares the result with the original.

Then you read:

- **You see where the difficult words are.** Terms are marked. Point at one to see the original, click it to get an explanation.
- **You can check any sentence.** Open the original beside the translation, point at a sentence and its pair lights up.
- **You can ask.** Select a passage and press "Simply", "Why" or "Example", or ask your own question. The answers stay with the article.
- **Nothing is lost.** Articles, translations, answers and your dictionary of terms are kept on your computer.

> **You need one of two programs: Claude Code or Codex**, signed in with your Claude or ChatGPT account. They do the translating, Readacross has no model of its own. If you already have one, there is no API key to get and no separate bill. If not, [setting it up](#set-up) is two commands.

**When you do not need it:** if you only want the gist of a page, the translator in your browser is instant and free. Readacross takes longer and uses your subscription limit. It is for articles you want to understand, not skim.

Ask about any passage, and the answer appears beside it:

![A paragraph, a question about it and the answer in simple words](docs/ask.webp)

Everything you have read is on the home page, in every language you translated it into:

![The home page with a list of articles](docs/home.webp)

The settings show the subscriptions you have and how much of the limits is left:

![Claude Code and Codex in the settings, with their limits](docs/subscriptions.webp)

## Download

The program itself needs no installer and no Node.js. After downloading it, [connect Claude Code or Codex](#set-up).

- **Windows:** [Readacross.exe](https://github.com/siarheirdn/Readacross/releases/latest/download/Readacross.exe). A single file, just start it. It unpacks for a few seconds every time. If Windows shows a warning, press "More info", then "Run anyway".
- **macOS:** [Apple silicon](https://github.com/siarheirdn/Readacross/releases/latest/download/Readacross-arm64.dmg) or [Intel](https://github.com/siarheirdn/Readacross/releases/latest/download/Readacross-x64.dmg). Drag the app to Applications. If macOS refuses to open it, run `xattr -dr com.apple.quarantine /Applications/Readacross.app`.
- **Linux:** [Readacross.AppImage](https://github.com/siarheirdn/Readacross/releases/latest/download/Readacross.AppImage). Make it executable and run it.

The warnings appear because the builds are not signed. Older versions are on the [releases page](https://github.com/siarheirdn/Readacross/releases).

## Set up

Readacross translates with Claude Code or Codex. **One of them is enough.** While neither is ready, the home page shows these same steps with buttons to copy the commands.

Open PowerShell on Windows, or Terminal on macOS and Linux.

**Claude Code**, for a paid Claude plan (Pro, Max, Team or Enterprise; the free plan does not include it):

1. Install. Windows: `irm https://claude.ai/install.ps1 | iex`. macOS and Linux: `curl -fsSL https://claude.ai/install.sh | bash`
2. Open a new window and sign in: `claude auth login`

**Codex**, for a ChatGPT account (every plan includes it, the paid ones have higher limits):

1. Install. Windows: `irm https://chatgpt.com/codex/install.ps1 | iex`. macOS and Linux: `curl -fsSL https://chatgpt.com/codex/install.sh | sh`
2. Open a new window and sign in: `codex login`

Then return to Readacross and press "Check again". The gear button opens the settings, where you choose between the two and see the limits that are left. If a command does not work, see the official guides: [Claude Code](https://code.claude.com/docs/en/setup), [Codex](https://developers.openai.com/codex/cli).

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

    git tag v0.18.0
    git push origin v0.18.0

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
- You sign in to Claude Code or Codex yourself, on their own pages. Readacross never sees or stores your password, token or key.
- By default you pay by subscription, and API keys found in the environment are not passed on, so that you do not get a bill by accident. To pay by key, choose "By API key" in the settings and set `ANTHROPIC_API_KEY` or `CODEX_API_KEY`.
