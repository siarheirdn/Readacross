# Readacross

**Translates difficult articles, and explains the hard parts while you read.**

1. **It understands before it translates.** It reads the whole article first, works out what it is about and how to write each term, then translates and checks the result against the original.
2. **You do not get stuck.** Click a term and get an explanation. Select a passage and have it said in simpler words, or ask your own question. No copying into a chat or a search, no losing your place.

![The original on the left, the translation on the right, the chosen term marked in both, its explanation in a card below](docs/side-by-side.webp)

It is a wrapper around Claude Code and Codex, and that is the point: it runs on the Claude or ChatGPT subscription you already have, with no API key and no extra bill.

Also:

- **Original and translation side by side.** Point at a sentence and its pair lights up.
- **Read less.** Ask what an article is about and what is useful in it, or get a condensed text: the same article without introductions, digressions and repetition. Neither needs a full translation first.
- **See where you asked.** The words you asked about stay underlined, and pointing at them shows the answer. The contents are on the left, made by meaning if the article has no headings. A map of the article on the right shows every note. Both panels fold away.
- **Your library is on your computer:** articles, translations, answers, dictionary. There is no Readacross server. The text goes only to the model you chose, and a term you click goes to Google.

## Compared with Google Translate

One paragraph of an [AWS article](https://aws.amazon.com/blogs/machine-learning/building-multi-tenant-agents-with-amazon-bedrock-agentcore/), English to Spanish, December 2026:

| Original | Google Translate | Readacross |
| --- | --- | --- |
| noisy neighbor mitigation | mitigación de vecinos ruidosos<br>*(dealing with loud neighbors)* | mitigación del efecto de vecino ruidoso<br>*(reducing the noisy neighbor effect)* |
| tenant observability | observabilidad de inquilinos<br>*(observing the tenants)* | observabilidad por inquilino<br>*(observability for each tenant)* |
| agentic applications | aplicaciones agentes<br>*("agents applications")* | aplicaciones agénticas |

On plain sentences the two are close. The difference is in the terms, and in a difficult article they carry the meaning. If you only want the gist of a page, Google Translate is instant and free, while Readacross takes longer and uses your subscription limit.

## Download

1. **Get the program.** No installer, no Node.js.
   - Windows: [Readacross.exe](https://github.com/siarheirdn/Readacross/releases/latest/download/Readacross.exe)
   - macOS: [Apple silicon](https://github.com/siarheirdn/Readacross/releases/latest/download/Readacross-arm64.dmg), [Intel](https://github.com/siarheirdn/Readacross/releases/latest/download/Readacross-x64.dmg)
   - Linux: [Readacross.AppImage](https://github.com/siarheirdn/Readacross/releases/latest/download/Readacross.AppImage), make it executable
2. **Connect Claude Code or Codex. Without one of them nothing is translated.** One is enough. The home page shows these commands until one is ready. Run them in PowerShell on Windows, in Terminal elsewhere:

   | | Claude Code | Codex |
   | --- | --- | --- |
   | Account | paid Claude plan | any ChatGPT plan, paid ones have higher limits |
   | Install on Windows | `irm https://claude.ai/install.ps1 \| iex` | `irm https://chatgpt.com/codex/install.ps1 \| iex` |
   | Install on macOS, Linux | `curl -fsSL https://claude.ai/install.sh \| bash` | `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` |
   | Sign in, in a new window | `claude auth login` | `codex login` |
   | Guide | [Claude Code](https://code.claude.com/docs/en/setup) | [Codex](https://developers.openai.com/codex/cli) |
3. **Paste the address of an article**, choose the language and press "Translate".

The builds are not signed, so the system warns you on the first start. Windows: "More info", then "Run anyway". macOS: `xattr -dr com.apple.quarantine /Applications/Readacross.app`.

<details>
<summary><b>More pictures</b></summary>

![A paragraph and a card below it that explains it in simple words](docs/ask.webp)

![The home page with a list of articles](docs/home.webp)

![Claude Code and Codex in the settings, with their limits](docs/subscriptions.webp)

</details>

<details>
<summary><b>All features</b></summary>

- **Pages behind a sign-in.** Open the page with Enter, sign in and press "Translate". If part of the page is selected (200 characters or more), only that part is taken.
- **Tabs.** Every page and article opens in its own tab. The first one, the home page, is pinned. Tabs come back on the next start.
- **Home page.** Articles, bookmarks, saved files, history and groups. One item can be in several groups: use the button or drag it.
- **The row above an article.** The title opens the address field, the site name opens the original page. Two switches with the languages show the original, the translation, or both side by side. Next to them are the originals of terms, the text size, and the "Translation" menu: another language, or translate again. Translations into different languages are kept, and switching between them costs nothing. "Translate again" asks first, because it uses your subscription limit. The last menu has bookmarks, groups, saving, printing, all explanations and the settings.
- **Side by side.** The original is on the left, the translation on the right. Point at a sentence and its pair lights up.
- **Brief.** "What it is about" writes a short summary above the article. "Condensed text" goes through the article paragraph by paragraph, throws out what gives the reader nothing and shortens the rest; a switch in the row changes between the condensed and the full text at no cost, and the original stays beside it. What counts as padding can be changed in the settings.
- **Points beside the text.** Point at a paragraph or a term, or select a passage, and points appear next to it. The word or the paragraph they are about is highlighted. They can explain, give an example or take your own question. A filled point already has an answer and opens at once, an empty one sends a request to the model. The answer opens in a card under the paragraph, as wide as the text, and explanations you already have open by themselves when you point at the term.
- **Pictures.** Point at a diagram or a chart and ask to explain it: the model looks at the picture, goes through its parts and translates the captions. This uses your subscription.
- **Right click** shows only what fits the place: a word, a selection, a paragraph, a picture (explain, save, copy), a link, or the whole article.
- **Terms** are coloured and underlined, in the translation and in the original: dots mean there is no explanation yet, a solid line means there is one. The original stands in brackets beside a translated term, which helps to learn the terms; "Terms" turns this on and off. Click a term without an explanation and Google's AI search answers in the same card: this does not use your subscription, and Google receives the term and the article title. The settings can switch this click to the model from your subscription.
- **Dictionary.** "Remember" at a term or a selected word sets how to write it in translations. The dictionary is shared by all articles but separate for each target language.
- **What is not the article,** such as menus and comments, stays in the original with a "Translate" button.
- **Questions.** Select words or a passage to ask about it. Answers are kept with the article, and paragraphs that have them are marked with a line.
- **Saving.** An article is saved as one HTML file with images and explanations, or as PDF. A web page is saved as MHTML or PDF.
- **Tokens.** The menu shows how many tokens each translation took, the home page shows the total for today, for 7 days and overall.

Shortcuts: Ctrl+T new tab, Ctrl+W close, Ctrl+Shift+T reopen, Ctrl+Tab next tab, Ctrl+L address, Ctrl+D bookmark, Ctrl+G add to a group, Ctrl+S save, Ctrl+P print, Ctrl+R reload, Ctrl+plus and Ctrl+minus zoom, F12 developer tools. On a Mac use Cmd instead of Ctrl.

</details>

<details>
<summary><b>How a translation is made</b></summary>

1. The model reads the whole article once and writes a guide: the subject, what matters most, and how to write each term.
2. The article is translated in parts. Every part gets the same guide and the end of the previous part.
3. An editor pass compares each part with the original and corrects distortions and clumsy phrases. It can be switched off, which roughly halves the usage. It works while the next part is being translated.

By default these steps use the mid-range model (Claude Sonnet, or the newest Sol in Codex), and questions use the cheapest one. The model, its thoroughness, the part size and the rules can be changed for each step in the settings.

</details>

<details>
<summary><b>Interface languages</b></summary>

The interface starts in English. You can switch it to Spanish, French, Russian or your own file in the settings. To add a language, in the settings press "Save a template", translate the values, fill in `_name` (the language name) and `_code` (for example `de`), then press "Add a language from a file". Keep words in braces, such as `{n}`, as they are. Missing lines are shown in English.

</details>

<details>
<summary><b>Development</b></summary>

Node.js 22.12 or newer is needed.

    npm install
    npm start          run from source
    npm test           run the tests
    npm run dist       build for the current system
    npm run smoke      start the build and check that it opens
    build.cmd          Windows: get the latest code, build it, put the exe in this folder

- `src/prompts.js`: instructions for the model. The rules that users can edit are in `locales/`, keys `model.*`.
- `src/agent.js`: runs Claude Code and Codex. `src/translate.js`: translates in parts. `src/api.js`: explanations and questions.
- `src/browser.js`: window, tabs, menu, saving and printing. `src/library.js`: groups, bookmarks, files, history.
- `ui/`: the pages of the program. `ui/readability.js` is Mozilla Readability 0.6.0 (Apache 2.0).
- `locales/`: interface languages. `src/languages.js`: target languages.

Every push to `main` is tested and built for Windows, macOS and Linux. To make a release, set the version in `package.json`, commit, then push a tag with the same number:

    git tag v0.27.0
    git push origin v0.27.0

GitHub builds the program and prepares a draft release with the files. Check it and press "Publish release".

</details>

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

## Who made it

A personal project, developed with the help of Claude. Not affiliated with Anthropic, OpenAI or Google.

Released under the [MIT license](LICENSE).
