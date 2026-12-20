# Frontier

A space RPG in the browser. Meet Mara in the station workshop, take your ship out past the Moon, and bring back enough salvage to give it another room. You can leave the helm and walk around inside.

![The workshop in Frontier, just before the first job](workshop.jpg)

**Play offline** runs the world in a Web Worker with SQLite compiled to WebAssembly. No account. Click **Keep offline** once on HTTPS or localhost and wait for **Available offline** before disconnecting. The whole game takes about 1.5 GB. A private window or a browser that clears site data can lose your captain. Use **System → Export save** to keep a copy.

**Play online** appears when a multiplayer server is available. Online captains can be exported to solo play, not the other way around. Importing replaces your local captain after confirmation. Use the same game version for transfers.

## Run it

Install [Bun 1.4.4](https://bun.sh) and FFmpeg 8+ with libopus. You'll need a recent desktop browser and Chrome for Testing for the graphics build. The clone includes all source assets, about 1.8 GiB. From the project directory:

```sh
bun install --frozen-lockfile
bunx @puppeteer/browsers install chrome@stable --path ~/.cache/frontier/chrome
bun run server
```

On platforms other than Apple silicon macOS, set `FRONTIER_CHROME` to the installed Chrome executable before starting the server. The first build generates geometry, lighting and audio. Open [localhost:3000](http://localhost:3000) when the server is ready. Use a regular window. WebGPU is preferred; the game also has a WebGL2 renderer.

## Make it yours

- `content/` holds quests, items, stations and star systems. `build/` generates meshes and packs from source.
- `src/client/` renders the game. `src/server/` runs the simulation, shared by the multiplayer host and `src/offline/`.
- `bun run check` checks types and content. Try `bun test tests/server/offline.test.ts` for a save transfer between native and browser SQLite.
- `bun run build:release` builds the game into `dist/`. Serve it at the site root over HTTPS. Don't expose development mode, state files, source maps or build reports. Include LICENSE and NOTICE with your build. Set `FRONTIER_REPOSITORY` to a GitHub repository URL at build time for the in-game source link.

I built Frontier with AI coding tools, generated artwork and generated audio. Forks and small pull requests are welcome. Please leave player data and credentials out of bug reports.

[MIT](LICENSE) for the work the contributors control. [Credits and third-party terms](NOTICE) cover fonts, science data and other materials.
