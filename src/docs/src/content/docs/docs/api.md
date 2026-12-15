---
title: API
---

# PDX Tools API

Before getting started with the PDX Tools API, you'll want to ensure you
have a PDX Tools account so you can get an API key. You can always
generate a new API key on the [account page](/account).

PDX Tools' philosophy is to have an overly simple API and push most of
the analysis client side so all uploaded saves can seamlessly take
advantage of new features as they are added to the analysis engine. If
it is desired to upload a save and then perform queries against the
save, then consider Skanderbeg's API.

Please use the [Discord](https://discord.gg/rCpNWQW) for help
with the API or if you have any suggestions.

## Upload

To upload a file to PDX Tools, it is easiest to run the [cli](https://github.com/rakaly/cli) which uses
this same endpoint and does all the heavy lifting. If an API is still
desired, below is the API endpoint:

```plain
POST https://pdx.tools/api/saves
```

All requests must be authenticated through [basic auth](https://en.wikipedia.org/wiki/Basic_access_authentication)
with your user id and API key.

All requests must contain the "pdx-tools-filename" HTTP header which
describes the filename of the uploaded files, as multipart/form-data is
not officially supported by the API.

The contents of the POST request will be the save. However, depending on
how the save is encoded, some additional steps must be taken. For saves
that are already a zip file, no additional steps are necessary and can
be uploaded. Saves that are not in a zip, must be first compressed in a
gzip-compatible format

First, an example request to upload a save that is a zip file.

```bash
curl "https://pdx.tools/api/saves" \
  --header "pdx-tools-filename: ita1.eu4" \
  --header "Content-Type: application/zip" \
  --data-binary @ita1.eu4 \
  --user "yourUserId"
```

Setting the content type header to plain text is not required for the
request to be accepted but is recommended to be future proof.

Once uploaded, the server will return a response resembling:

```json
{
  "save_id": "xxx"
}
```

<details>
  <summary>Field breakdown</summary>
  <dl>
    <dt>save_id</dt>
    <dd>
      The unique identifier for the uploaded save. The save will be publicly
      hosted at /eu4/saves/xxx
    </dd>
  </dl>
</details>

If the file uploaded would consume a save slot but none are remaining,
then an HTTP 400 response is returned.

All API errors will return a JSON response that contains a user-friendly
"msg" field.

## Open saves from a desktop program

A program on the player's computer, such as a save manager, can open saves
in PDX Tools without uploading them. The saves stay on the player's
computer: PDX Tools copies them into the browser and analyzes them there.

The program serves a page on a loopback address (`localhost`, `127.0.0.1`
or `[::1]`). When the player clicks a button on that page, it opens
`https://pdx.tools/import` with `window.open` and talks to it with
`postMessage`:

1. PDX Tools sends `{ type: "pdx-tools:ready", version: 1 }`.
2. The program offers its saves:
   `{ type: "pdx-tools:offer", version: 1, saves: [{ name, size }] }`.
   `name` is a file name with the game's extension (`.eu4`, `.eu5`, `.ck3`,
   `.hoi4`, `.rome` or `.v3`), and `size` is its length in bytes. All
   saves of an offer are of one game, and only EU4 and EU5 offers may hold
   more than one. Offer saves oldest first: PDX Tools opens the last one. It shows the offer to
   the player, who opens or cancels it.
3. For each save in turn, PDX Tools sends
   `{ type: "pdx-tools:request", index }`, and the program replies with
   `{ type: "pdx-tools:save", index, save }`, where `save` is a `Blob` (or
   `File`) of exactly the offered size.
4. PDX Tools ends with `pdx-tools:done`, `pdx-tools:cancelled`, or
   `{ type: "pdx-tools:failed", reason }`. After `done`, the window shows
   the save and no longer answers messages.

Reply to `event.origin`, and check that messages come from the window you
opened. Fetch a save only when it is requested, so a large offer is never
held in memory at once.

```js
const pdxTools = window.open("https://pdx.tools/import");
window.addEventListener("message", async (event) => {
  if (event.source !== pdxTools) return;
  const { type, index } = event.data;
  if (type === "pdx-tools:ready") {
    const saves = [{ name: "ita1.eu4", size: 2048000 }];
    pdxTools.postMessage({ type: "pdx-tools:offer", version: 1, saves }, event.origin);
  } else if (type === "pdx-tools:request") {
    const save = await (await fetch(`/saves/${index}`)).blob();
    pdxTools.postMessage({ type: "pdx-tools:save", index, save }, event.origin);
  }
});
```

## Melt

Melting is the process of converting a binary encoded (eg: an ironman
save) into a plaintext save.

To melt a save offline, one can use the [cli](https://github.com/rakaly/cli) or interface with
[librakaly](https://github.com/rakaly/librakaly), which is a
shared library that one can integrate with any programming language.

There is no API endpoint for melting.
