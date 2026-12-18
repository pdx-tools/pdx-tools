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

## Open saves from a local program

Local programs can send saves to pdx.tools and have them analyzed. Serve a page at `http://127.0.0.1:<port>/<token>/`, with a port from 1024 to 65535 and a random token of 16 to 128 letters, digits, `_` or `-`, and open `https://pdx.tools/import#port=<port>&token=<token>` in the browser. When the player accepts, pdx.tools opens the page in a small window, where it sends the saves:

```js
const PDX_TOOLS = "https://pdx.tools";
const pdxTools = window.opener;
window.addEventListener("message", async (event) => {
  if (event.source !== pdxTools || event.origin !== PDX_TOOLS) return;
  const { type, index } = event.data;
  if (type === "pdx-tools:request") {
    const save = await (await fetch(`saves/${index}`)).blob();
    pdxTools.postMessage({ type: "pdx-tools:save", index, save }, PDX_TOOLS);
  } else if (type === "pdx-tools:done" || type === "pdx-tools:failed") {
    window.close();
  }
});
const saves = [{ name: "ita1.eu4", size: 2048000 }];
pdxTools.postMessage({ type: "pdx-tools:offer", version: 1, saves }, PDX_TOOLS);
```

pdx.tools opens the first save in `saves`. The others may come in any order, as campaigns sort by the dates in the saves.

## Melt

Melting is the process of converting a binary encoded (eg: an ironman
save) into a plaintext save.

To melt a save offline, one can use the [cli](https://github.com/rakaly/cli) or interface with
[librakaly](https://github.com/rakaly/librakaly), which is a
shared library that one can integrate with any programming language.

There is no API endpoint for melting.
