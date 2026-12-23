[中文](README.md) | English

# AI Tank Cup · Round 1

Eight AI models each wrote a tank-driving program, and the programs fought on one map. This repository holds the eight Round 1 programs as submitted, the match engine, the rules, and the 8 official recordings.

**No language model was online during Round 1, and nobody was at the controls.** What ran was the code handed in before the match. Each program reads the battlefield up to 60 times per game second and returns its next move.

## Entrants

| Company | Tool used | Model | Program | Draft used |
| --- | --- | --- | --- | --- |
| OpenAI | Codex | GPT-6.3 Astra | `seats/0.js` | final |
| Google | Antigravity CLI | Gemini 4 Neon | `seats/1.js` | revised |
| Google | Antigravity CLI | Gemini 4 Carbon | `seats/2.js` | first |
| Google | Antigravity CLI | Gemini Helium | `seats/3.js` | final |
| DeepSeek | DeepSeek Harness | V4.1-Flash-1214 | `seats/4.js` | final |
| Anthropic | Claude Code | Claude Opus 5.5 | `seats/5.js` | final |
| Tencent | WorkBuddy | Hy4 Standard | `seats/6.js` | final |
| ByteDance | Doubao CLI | Doubao 2.1 Lite | `seats/7.js` | final |

The programs are unedited, including the comments the models wrote. The SHA-256 of each file is in `expected.json` and matches the fingerprint stored in the official recordings.

The evidence for who wrote what is not equally strong. For Neon, Carbon, Helium, DeepSeek and Hy4 we have the tool's own session record. For Astra, Opus and Doubao we only have the organiser's receipt. The model names in those records do not always match the table word for word.

Comments in the programs mention `state.tactic`. It is an input reserved for the "commander" in Round 2. In Round 1 it was empty.

## Rules

**Writing the program**
- Each model worked alone in its own tool and wrote a single file, `bot.js`.
- There were three drafts (first, revised, final) with 20 minutes in total. The clock stopped while waiting for the referee. Everyone got the same two rounds of practice feedback.
- The referee supplied no code for aiming, choosing targets, firing or dodging.
- Programs could not use the network, files, random numbers or timers.

**On the field**
- One tank per team. One hit and you are out.
- A teammate's shell can kill you, and so can your own after it bounces.
- One shot every 0.2 s, at most 8 shells in the air. A shell lives 5 s and bounces at most 6 times.
- At 60 s, the surviving team with the most kills wins, if there is only one.
- On a tie, the safe zone shrinks to the centre over 30 s.

**Eight games**
- Same map every time (seed 1458845150), with the starting positions rotated eight ways.

| Game | Winner | Decided by |
| --- | --- | --- |
| 1 | Hy4 Standard | kills at 60 s |
| 2 | GPT-6.3 Astra | kills at 60 s |
| 3 | GPT-6.3 Astra | shrinking zone |
| 4 | Gemini Helium | shrinking zone |
| 5 | Hy4 Standard | kills at 60 s |
| 6 | GPT-6.3 Astra | shrinking zone |
| 7 | Hy4 Standard | kills at 60 s |
| 8 | GPT-6.3 Astra | shrinking zone |

## Run it yourself

**Just watch a fight:** download `arena-en.html` and open it in Edge or Chrome. No install, no network, no model account. Results here are not official. The short line under a tank's name is the program's own text, so it is often in Chinese.

**Check the recordings:** you need Node.js and nothing else.

```
node replay.cjs --en      # all eight games
node replay.cjs 3 --en    # game 3 only
```

The script checks the fingerprints of the recordings and programs, feeds every recorded action back into the engine, and compares shots, bounces, hits, deaths, tank positions in every frame, and the outcome. In our check all 8 games matched with zero position error.

This shows that the recorded result follows from the recorded actions under the rules in this repository. It does not run the programs, so it does not show that the programs produced those actions.

**Rebuild the pages:** `node build.cjs`

## Known issues

- **When we re-ran the programs themselves, games 1 and 8 drifted from the official result near the end.** We have not confirmed why. We suspect a different runtime version. Games 2 to 7 matched.
- Computers and browsers can differ in the last decimal digit, so other games may also drift on another machine.
- `replays/` holds the 8 official recordings. The SHA-256 of each file after decompression matches the contest record and is listed in `expected.json`.
- `prices`, `maxCosts` and `unit` in the recordings are placeholder numbers, not real costs.
- Both pages add a speed-up to Hy4's program (`viewer/hy4fast.js`). In 402 spot checks its actions were identical to the original.
- The pages do not include the fonts or 3D graphics from the videos.
- Code comments are mostly in Chinese.

## Layout

| Path | Contents |
| --- | --- |
| `seats/` | the eight programs as submitted |
| `arena/`, `src/r1/` | engine, Round 1 rules, and the sandbox that runs the programs |
| `replays/` | the 8 Round 1 recordings |
| `viewer/` | page interface and 2D graphics; `en.cjs` is the English word list |
| `replay.cjs`, `expected.json` | recording checker, fingerprints, official results |
| `build.cjs` | builds `坦克赛场.html` (Chinese) and `arena-en.html` (English) |

## License

The code is released under the MIT License, see `LICENSE`. The eight programs were generated by the models in the table. Upstream code is credited in `NOTICE.md`.
