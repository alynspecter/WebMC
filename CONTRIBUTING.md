# Contributing to WebMC

Thanks for wanting to help! WebMC is one project in one place: this repository. Contributions are very welcome, but the code is **not** open for separate versions, re-uploads or other projects. Please read this before you start.

## The licence in short

WebMC is under the [PolyForm Strict License 1.0.0](LICENSE.md):

- ✅ You may download, run and play WebMC for personal, non-commercial use.
- ✅ You may change the code **only to contribute those changes to this repository**. The extra permission below covers this.
- ❌ You may not publish your own modified version, re-upload WebMC elsewhere, sell it, or use its code in another project.

## Extra permission for contributors

In addition to the licence, alynspecter (the licensor) grants you permission to:
- copy and change the software;
- keep a fork or a branch with your changes;

**solely to prepare, test and submit contributions to https://github.com/alynspecter/WebMC.** This permission does not let you distribute or publish a modified version for any other purpose, and it ends for any fork that is used for something else.

## Your contribution

By submitting a contribution (a pull request, a patch, or code in an issue), you confirm that:

1. it is your own work, or you have the right to submit it;
2. you grant alynspecter a perpetual, worldwide, royalty-free, irrevocable licence to use, change, distribute and relicense your contribution as part of WebMC, under any terms;
3. it contains no Mojang code or assets: no textures, sounds, decompiled game code or files from the game JAR.

## How to help

1. **Open an issue first** for anything bigger than a small fix, so we can agree on the approach.
2. **Regular contributors** can be added as collaborators and push branches straight to this repository. Otherwise, use a fork only to open a pull request.
3. Before you submit:
   - `npm test` and `npm run typecheck` must pass;
   - add a test for new protocol decoding or game logic where you can;
   - update `STATUS.md` with what you verified, and how: unit, fixture, or live on a real server.
4. Keep pull requests focused: one fix or feature per PR.

## Reporting bugs

Use the issue tracker; the README's *Reporting bugs* section lists what to include. Never post packet captures publicly: they contain player names, chat and server addresses.
