# Unfold

Paste a public GitHub link, or choose a folder on your computer, and get a guided tour of the whole codebase. It starts at the first file that runs and follows the code from there.

Try it online: https://unfold-lake.vercel.app

## Start it

You need [Node.js](https://nodejs.org) 22 or newer, and Git for the GitHub link option.

```bash
npm install
npm start
```

Then open http://localhost:4870.

## What the guide covers

| Chapter | What it answers |
| --- | --- |
| Start here | What is this project, and which file runs first? |
| Mind map | What should I learn, in which order? Click a numbered box to open the next ones. |
| Built with | Which languages and libraries does it use, and what is each one for? |
| Folders | What is every folder and file for? |
| How it works | Which part uses which, step by step from the start? |
| Pages and data | Which pages, API routes and stored data does it have? |
| Run it | Which commands start it, and which settings does it need? |
| Read the code | Which files should I read first, and why? |
| Ask a question | Anything else (needs an API key) |

## Turn on AI (optional)

Copy `.env.example` to `.env`, add a key from [platform.claude.com](https://platform.claude.com), and restart. AI then writes longer explanations and answers questions.

Each AI request sends up to about 300,000 characters of the project's code to Anthropic and is charged to your account. The default model is Claude Opus 5.6, which requires 30-day data retention. Set `UNFOLD_MODEL` in `.env` to use another one.

## Two ways to use it

| | On your computer | On the website (Vercel) |
| --- | --- | --- |
| Where the code is analysed | A small server on your computer | Your browser |
| GitHub links | Downloaded with Git | Passed through `api/repo.js`, not stored |
| Folders you choose | Stay on your computer | Read in your browser, never uploaded |
| Saved projects | The `data` folder | That browser's own storage |
| AI | With your API key | Off, so visitors cannot spend your credit |

The website at unfold-lake.vercel.app updates by itself after every push to `main`. Other branches get their own preview link.

To put your own copy online, sign in with `npx vercel login`, then run `npx vercel --prod`. The settings are in `vercel.json`. Do not add an API key there: the website does not use one.

## Privacy and safety

- When you run it yourself, Unfold only answers requests from your own computer.
- Code from the projects you add is never run.
- Files that usually hold secrets (`.env`, `.pem`, `credentials.json` and similar) are listed but never opened. A password written inside an ordinary code file is not detected.
- Projects you add are saved until you press Remove.

## How the code is organised

- `public/`: the website
- `public/engine/analyze.js`: builds every chapter's content
- `public/engine/imports.js`: works out which files use which
- `public/engine/catalog.js`: the plain-language dictionary of libraries, folders and files. Add entries here to improve explanations.
- `public/hosted.js`: does the server's job inside the browser on Vercel
- `api/repo.js`: passes GitHub downloads to the browser on Vercel
- `server.js`: the local web server and its API
- `lib/source.js`: downloads a repository with Git
- `lib/ai.js`: the optional AI requests

Run the tests with `npm test`.

## Limits

- Links between files come from import statements. Connections made only while the program runs can be missing.
- Files are linked for JavaScript, TypeScript, Vue, Svelte, Astro, Python, Go, Java, Kotlin, Rust, Ruby, PHP, C, C++, C#, Swift and Dart. Other languages appear in the folder chapter only.
- Only public GitHub repositories can be opened by link. Use the folder option for private ones.
