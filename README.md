<h1 align="center">
<a href="https://pdx.tools">PDX Tools</a>
  <br/>
  Explore the world you created
  <br/>
  <a href="https://discord.gg/rCpNWQW"><img alt="Discord" src="https://img.shields.io/discord/712465396590182461?logo=discord&logoColor=white"></a> <a href="https://github.com/pdx-tools/pdx-tools/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/pdx-tools/pdx-tools/actions/workflows/ci.yml/badge.svg"></a> <a href="https://preview-pdx.pdx-tools-previews.workers.dev"><img alt="Preview: canary" src="https://img.shields.io/badge/preview-canary-yellow"></a> 
<br/>
<br/>
  <img src="src/app/app/components/landing/gallery-map.webp?raw=true">
</h1>

PDX.Tools is the workbench for [EU4](https://en.wikipedia.org/wiki/Europa_Universalis_IV) insights and storytelling. No installs, just drop a save file and watch your world unfold. Everything parses locally until you choose to share.

Ready to explore maps, timelapses, and charts?

- See the hidden levers: Analyze institution development pushes, plan religion swaps, line up inheritances, and discover events that haven't fired yet so you can pivot before it's too late.
- Stay in the flow: Surface the same stats you'd dig for in-game, only faster than launching the client.
- Keep every era alive: Load saves on old patches alongside the latest version and compare them in one place.
- Tell richer stories: With interactive maps, time-lapse videos, screenshots, new map-modes, and offline exports, AARs practically write themselves.
- Share and compete: Upload saves and compete in the global achievement speedrun board that favors recent patches, keeping the leaderboard evergreen and fresh.
- Extensible: Support already stretches beyond EU4 to [EU5](https://en.wikipedia.org/wiki/Europa_Universalis_V), [CK3](https://en.wikipedia.org/wiki/Crusader_Kings_III), [HOI4](https://en.wikipedia.org/wiki/Hearts_of_Iron_IV), [Victoria 3](https://en.wikipedia.org/wiki/Victoria_3), and [Imperator](https://en.wikipedia.org/wiki/Imperator:_Rome). Every adapter melts binary saves into human readable files, and are ripe for contributions!

## Contributor Guide

If you'd like to contribute, you've come to the right place! This README should hopefully get you started on your journey. If you get stuck or have a bug report you can [file it here](https://github.com/pdx-tools/pdx-tools/issues) or chat about it [on the discord](https://discord.gg/rCpNWQW)

### Setup Instructions

1. Install [mise](https://mise.jdx.dev/). It manages the tool versions used by this repo, and the development tasks install the project dependencies. See [mise install instructions](https://mise.jdx.dev/installing-mise.html#installation-methods). Windows users with winget can run:

   ```cmd
   winget install jdx.mise --version 2026.9.17
   ```

2. Start the full development environment:
   ```bash
   mise run dev
   ```
   Open [http://localhost:3001](http://localhost:3001).

No game is required. If EU4 or EU5 is installed through Steam, `mise run dev` compiles the game files that their save pages need, and compiles them again after a game update. Saves from the other games work without game files.

To compile a single directory or bundle, supply its path. `mise run dev` does not replace these assets:

```bash
mise run assets:compile "/path/to/Europa Universalis V"
```

### Dev Container

Those comfortable with Docker: PDX Tools repo contains a [Dev Container](https://code.visualstudio.com/docs/devcontainers/containers), which will automate setting up a complete development environment. EU4 and EU5 contributors may need to mount the respective games as read-only docker volumes so pdx.tools can read game files.

### Windows Dev Drive

For Windows contributors, it is recommended to develop pdx.tools on a [Dev Drive](https://learn.microsoft.com/en-us/windows/dev-drive/) to optimize access to the many small files for Rust and JS dependencies used during development.

Cargo (the Rust package manager) will need to be configured to store dependencies on the dev drive (assumed to be `D:\` in the code example)

```cmd
setx /M CARGO_HOME D:\packages\cargo
```

The JS package manager, pnpm, does not need to be configured as `pnpm store path` will automatically default to the dev drive, but for completeness, can configured for consistency:

```cmd
pnpm config set store-dir D:\packages\pnpm
```

### Start server

To run only the frontend:

```bash
mise run dev:app
```

This starts the web server on port 3001.

To run the full development environment, including the backend services:

```bash
mise run dev
```

### Check your changes

Before you open a pull request, format, lint, and type check the code. The type check needs the generated Wasm bindings and types:

```bash
mise run format
mise run lint
mise run build:wasm ::: 'dev:app:setup:**' ::: typecheck
```

Then run the tests for the code that you changed:

```bash
mise run test:cargo
mise run test:app:unit
```

`mise tasks` lists the other tasks, such as the browser tests.

### Binary / Ironman saves

By default, ironman and binary files will be unparsable. If you are in possession of a binary token file, you can unlock processing binary saves by placing the token file under the assets directory:

```plain
assets/tokens/eu4.txt
assets/tokens/eu5.txt
assets/tokens/ck3.txt
assets/tokens/hoi4.txt
assets/tokens/vic3.txt
assets/tokens/imperator.txt
```

They will be detected and integrated when the dev server is restarted.

## Contributor Project Guide

![PDX Tools architecture](assets/dev/pdx-tools-architecture.png)

### Design Strategy

What follows is **opinionated** documentation for the vision that grounds PDX Tools development and deployment based on past experience.

PDX Tools is a [**frictionless**](#frictionless) web app that features second-to-none [**performance**](#performance) in save file analysis with a [**fault-tolerant**](#fault-tolerant) and [**spartan**](#spartan) backend for hosting files and an achievement leaderboard.

#### Frictionless

There should be minimum friction between a user hearing about PDX Tools and their first save analysis. For that reason, PDX Tools is a web app:

- There is nothing the user needs to download and install
- A web app has less of a chance of being flagged by antivirus
- Sans browser differences, browsers present a unified API for app development with the same look and feel
- Updates are automatically applied whenever the user visits the site

Once the site is loaded, the experience remains frictionless with user registration not required for local save analysis.

To facilitate sharing a save file with others, users can upload the file to the server after logging into Steam. The majority of the gaming user base should already have a Steam account, as Steam is a major distributor of Paradox games.

PDX Tools should strive to be compatible with a large portion of major browsers, so users aren't forced to download and install a specific browser.

- PDX Tools is only possible due to the [ubiquity](https://caniuse.com/wasm) of WebAssembly support.
- Secondary features, like the file watching via the [File System Access API](https://caniuse.com/native-filesystem-api) are fine to be limited to only browsers that support the feature.
- An exception, PDX Tool's WebGL2 map predated the implementation in Safari, but user data showed that Safari usage to be in the low single digits and was determined to be a fine trade-off for this keystone feature.

PDX Tools is geared towards desktop users with a dedicated GPU, however mobile users and integrated GPU users should still be able to use PDX Tools, so they don't need to wait until they are at a more powerful computer to derive value.

- The native texture size in PDX Tools is 5632px wide, but lower end GPUs may only have a max texture size of 4096, so the textures are split into two 2816px images and stitched together at runtime.
- The width of the default float point precision (`mediump`) is often 32 bits on dedicated GPUs but 16 bits elsewhere. Instead of annotating with high precision (`highp`) and suffering performance consequences, meticulous device testing teased out exactly where high precision was necessary.

#### Fault-tolerant

While PDX Tools receives invaluable community contributions via knowledge sharing and suggestions, the site is first and foremost a side project with a bus factor approaching 1. Therefore, everything should be built such that in the event of a catastrophe (eg: backend goes down or service billing issues) the main use case of save file analysis is not impeded.

Ensuring the site can be composed of static files onto a CDN is a cheap (ie: free) way to introduce fault tolerance. By embedding the file analysis engine inside static files, client side compute is leveraged for local and remote files. The backend plays no role in analysis. The static files contain the code and S3 contains the data.

PDX Tools is a heavily aligned SPA; everything takes place inside a single view, so no one can fault the reliance on React to drive the UI. [React Router](https://reactrouter.com/) runs in a Cloudflare Worker, where it renders pages and provides an API to coordinate authentication and database actions. Save analysis stays in the browser.

Increasing fault tolerance further seems to have doubtful value. It is ok to have a dependency on the domain name and internet connection.

#### Performance

Countless hours have been spent optimizing every level of the PDX Tools stack. Rust is a major component in the performance story, not because it is inherently fast, but it allows one the ability to eke out every last bit of performance while still being ergonomic and less error prone.

At the lowest level, the save file parser is modeled after the tape-based library [simdjson](https://github.com/simdjson/simdjson), known for parsing JSON at gigabytes per second. All performance hypotheses are executed against realistic benchmarks. Profiling via valgrind and kcachegrind have been invaluable in pinpointing potential performance hot spots.

Failed optimization hypotheses like rewriting the [parsing loop to use tail calls](https://blog.reverberate.org/2021/04/21/musttail-efficient-interpreters.html) led to the discovery that patterns in the data can be exploited to make the branch predictor much more successful.

Doing less work is often more performant, so users of the parsing library can opt into parsing and deserializing in a single step which allows the parser to skip data unnecessary for deserialization.

The parser is routinely fuzzed as new optimizations may uncover undefined and potentially unsafe behavior.

The performance characteristics of native code do not always translate to Wasm. PDX Tools stressed Chromium's allocator and a [bug was filed](https://bugs.chromium.org/p/chromium/issues/detail?id=1294262) as it was 100x slower than Firefox on certain platforms. Within a span of a month, Chromium's team identified and fixed the issue.

Save files are Deflate zip files. Profiling showed the DEFLATE algorithm as a major contributor so an [investigation was launched](https://nickb.dev/blog/deflate-yourself-for-faster-rust-zips/) which found removing abstractions yielded a 20% increase in read throughput and switching to libdeflate had an 80% improvement.

Deflate is no longer state of the art. [An exploration](https://nickb.dev/blog/there-and-back-again-with-zstd-zips/) into comparing Deflate zips, with Brotli tarballs and Zstd zips showed that Zstd at level 7 could reduce the payload by half without significant latency and app bloat when embedded in Wasm. Reducing the storage and bandwidth requirements by half is a win that can't be understated.

The game assets required are dependent on the version of the game a save file is from. To facilitate concurrent initialization of game assets, PDX Tools peeks at the save file to determine the game version, reports it out, and then parses the entire file while game assets are fetched and decoded.

Game data assets are encoded with [bitcode](https://github.com/SoftbearStudios/bitcode) and then zstd compressed. Bitcode yields the smallest payloads after compression, and decoding into types that borrow their strings from the decompressed buffer costs a fraction of the decompression itself, so a zero-copy format has little left to save. Token data, which is accessed in a hot loop, uses a custom format of its own.

All uploaded files need to be reparsed on the server to verify data. Parsing files is the most intense action on the backend, and removing the responsibility would allow backend deployment on even the most trivial of instances. It was decided to spin the parsing functionality into its own microservice, but the memory requirements (1 GB) proved too much for [many cost efficient hosts](https://nickb.dev/blog/too-edgy-a-serverless-search/). In the end, Rust and GCP's Cloud Run proved a great match with its low cold start latency and elastic scaling.

#### Spartan

In an effort to keep the backend simple and cost efficient, the backend can be considered spartan. Both the Postgres database and the backend for interoperating with it have been designed to be self-hosted on the same instance.

Redis is conspicuously missing from the architecture. It would be a good fit with [sorted set guides](https://redis.io/docs/data-types/sorted-sets/) and [use cases](https://redis.com/solutions/use-cases/leaderboards/) catering directly to leaderboards. It also would be perfect as a session store to know whether a user session is still valid. Redis is missing as two databases are harder to manage than one. We can [fashion a leaderboard out of Postgres](https://nickb.dev/blog/favoring-sql-over-redis-for-an-evergreen-leaderboard/), and session reuse after logout is not a large enough threat vector so stateless JWT tokens are an ok compromise for user sessions.

Self-hosted Postgres is the database of choice for persisting data related to users and their saves. CRUD operations play an important but small role, and scalability is not a concern. Hosted databases like RDS or Neon charge for instance hours and would be an outsized cost on the service. Alternative providers that use DB size and rows read like PlanetScale, are attractive but would require a migration to MySQL, which, while an adequate database, is something to consider if database scalability becomes a concern.

One could make the argument that the database could be even easier to manage if SQLite was used, which would make the data housed in a single file and eligible for global replication services like Turso and the upcoming Cloudflare D1. Besides database scalability not being a current concern, SQLite's lack of efficient array indexing would require a schema change to add a table for achievement leaderboard calculations, and having only one row in one table for each uploaded save would be tough to give up.

Uploaded files are sent to S3 through the backend. This may be surprising, as when talking about uploading user content to a bucket, the default recommendation is to always use a presigned URL so that the user uploads directly, bypassing the backend. However, the simplicity of sending files through the backend to be parsed and persisted to the database in the same step as the upload should not be underestimated. When the site ran on Next.js, this meant splitting it between hosting providers to avoid the Vercel body limit, and the compromise was still worth it. Read the [dedicated article](https://nickb.dev/blog/split-nextjs-across-hosting-providers-and-advocate-for-direct-s3-uploads/) for more information.

## Asset releases

`assets/catalog.json` lists the supported releases of each game in ascending sequence, with their Steam branch, game version, and bundle checksum. The bundle name comes from the game version: `1.37.5` gives `eu4-1.37.zip`. The latest release supplies the shared images and the default version of the application.

For a new release:

1. Add its entry to the end of the releases in `assets/catalog.json`. Set `sha256` to an empty string until publication.
2. Run `mise run assets:steam:bundle -- --game eu5 --version 1.4` to download and bundle the release. This maintainer task requires SteamCMD and a Steam account that owns the game.
3. Run `mise run admin:assets:compile:all -- --game eu5` to compile the local bundles, and examine the compiled assets.
4. Run `mise run admin:assets:publish`. This task uploads the bundles and writes their checksums to `assets/catalog.json`. Commit the file.

To bundle the game files that Steam installed, run `mise run assets:bundle`. If the bundler cannot find the game version, supply it with `--game-version`.

`mise run admin:assets:sync` downloads the bundles that the catalog lists and checks their SHA-256 values. It requires bucket credentials. CI uses the catalog as the cache key for the bundles.

The bucket stores each bundle by name and checksum, for example `eu5-1.4-<sha256>.zip`. Publication adds objects and does not replace them. Thus, a branch can publish new bundles and the other branches continue to use the bundles that their catalog lists.

For a new EU4 DLC, also update achievement detection, add the new 1444 entry, and generate binary tokens.
