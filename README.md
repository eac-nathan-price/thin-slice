# Thin Slice

A 3D print studio that runs in the browser: arrange parts on build plates, give any part or volume
its own settings, slice on your own computer and preview the result. It can be used headless, so
another application can supply the interface.

Slicing stays on the visitor's computer. Cloud printing is optional. Needs Chrome or Edge (see Serving).

## Use it

```bash
pnpm install
pnpm dev            # the full studio
```

In another application, serve `dist/app/` from your own origin and import the small MIT client. The
studio runs in a frame of its own, showing or hidden:

```ts
import { connectStudio } from 'thin-slice';
const studio = await connectStudio(host, { base: '/studio/', headless: true });
await studio.open('part.stl', bytes);
const { plates, file } = await studio.slice();
```

`openAll` takes any mix of STL, OBJ, 3MF and zip files at once and spreads them over the plates.

`StudioCalls` and `StudioEvents` in `src/client/index.ts` list everything it can do: shapes, volumes,
text, cutting, painting, arranging, every setting with its label and type (`catalog`), what is wrong
and what fixes it (`problems`), and the moves of a sliced plate (`toolpath`).

An application that keeps the document itself passes whole projects as plain data. Meshes and
painting are only named in them, so each is sent once:

```ts
const project = await studio.project();
const data = await studio.data(names);              // the ones you do not have yet

const missing = await studio.load(project);         // answers the names it has no data for
if (missing.length) await studio.load(project, dataFor(missing));
```

The same content always gets the same name, unless you load it under one of your own. `load` and
`clear` start over, so undo is then yours to keep; the studio holds on to recent data for it. Ids are
random in a headless studio, so projects from different people can be joined.

If your page already serves the same engine, pass its address as `engine` and it is not downloaded
twice. `bambu-slicer.wasm` has to be beside it, under the same `?v=`.

## Printer presets and custom machines

Choose **Printer → Model** to browse by manufacturer. The nozzle selector changes the available
processes. The studio keeps the layout relative to the bed centre when switching to or from a
non-Bambu printer. Check the bed size, temperatures, filament and start and end commands before
printing. Changing manufacturers resets filament overrides. Undo restores the previous setup.

| Presets | Available output |
| --- | --- |
| Bambu Lab | Sliced 3MF and the print options below |
| Prusa MK3S and MINI, Anker, Anycubic, Creality, Elegoo, Geeetech, Tronxy, Voron and Voxelab | **Export G-code** for the selected plate using bundled printer, process and filament profiles |
| Snapmaker A150, A250 and A350 | Single-extruder generic Marlin G-code |
| Ultimaker 2 and 2+ | Generic Marlin G-code with 2.85 mm filament. Requires Marlin mode |
| Prusa MK4, MK4S, CORE One and XL, Snapmaker Artisan, J1 and U1, Ultimaker 3 and S5, MakerBot Replicator, Replicator+, Sketch and Sketch Large | Layout, slicing preview and editable projects only. Machine-specific startup, tool changes or job packaging still needed |

Non-Bambu presets support one filament. Their output has been tested with the slicing engine only.
Check machine-specific limits and any required firmware macros, particularly on Klipper machines.
Preview-only profiles approximate the build volume with a single 0.4 mm nozzle. The raw slice
archive is for preview and inspection. Use the indicated export action for printer files.

**+ Custom printer** adds a rectangular, front-left-origin Marlin or Klipper printer. Enter the
usable build volume, nozzle diameter (0.2–1 mm), filament diameter and heated bed setting. Blank start/end
fields use generic homing, heating and shutdown commands. An override replaces that entire sequence.
Check your machine's homing and levelling requirements. Unheated mode removes standard M140/M190
commands. Review any custom macros separately. Profiles added through the interface are saved in
this browser for this origin. Recreate a custom preset before opening its project on another device.

Headless hosts can read `vendor`, `output` and `note` from `studio.printers()`. Register custom
machines in each session before loading their projects. For example, after opening a model,

```ts
await studio.addCustomPrinter({
  name: 'Workshop', width: 220, depth: 220, height: 250,
  nozzle: 0.4, filament: 1.75, firmware: 'marlin', heatedBed: true,
});
await studio.slice(0);
const gcode = await studio.exportGcode(0);
```

## Bambu Lab printing from the browser

Choose the printer preset and nozzle, use **Slice plate** for one plate, review the toolpath,
then choose **Print**. Changes invalidate the slice. The print copy identifies Thin Slice in
the application metadata, slice headers and G-code comment. XML namespace and file-format
version markers are retained for compatibility. Local editing and ordinary exports are unchanged.

### Direct Bambu Cloud (experimental)

Run `pnpm dev:cloud` on your computer and open the printed `http://127.0.0.1:…` address
in a top-level Chrome or Edge tab. This starts the studio with a single-user, loopback-only
service. The normal dev server and static build have no cloud API. Do not expose the dev
server or forward it to other users.

1. Under **Print → Bambu Cloud**, request a code for your global Bambu account. Enter it
   in Thin Slice. The local service sends the email and code to Bambu. It holds the account
   token in memory for one submission or ten minutes. Closing the dialog asks it to sign out
   locally. No password, account token or printer access code is stored in browser storage.
2. Choose an idle, online printer matching the model and nozzle. Use one nozzle and filament
   1 with an external spool or a slot in AMS A. Check the actual spool, nozzle, build surface
   and clear bed. Stay nearby for the first layer.
3. **Upload and start print** sends the sliced project (including geometry and settings)
   to Bambu Cloud and requests an immediate print with bed leveling. Limits are 100 MB compressed
   and 500 MB unpacked. A failed dispatch can still leave a project or history entry on your account.

A task ID confirms cloud submission only. **Check the printer before retrying.** Thin Slice
does not resend a job automatically. The service uses community-documented HTTPS APIs and
identifies itself as Thin Slice on all requests, including storage PUTs. It never forwards
the account token to storage. Bambu may deny access, require additional app authorization,
or accept a task that firmware refuses. There is no fallback to another client identity.
Use this only with an authorized account and printer under Bambu's terms.

See [Bambu's cloud access statement](https://blog.bambulab.com/setting-the-record-straight-on-cloud-access-and-community/),
[Home Assistant's account integration](https://github.com/greghesp/ha-bambulab/blob/main/custom_components/bambu_lab/pybambu/bambu_cloud.py)
and [community print tests](https://github.com/yekta/bambu-studio-mcp/blob/main/docs/net.md).
The direct route has been tested with simulated cloud responses. A real printer and current
Bambu authorization are needed for end-to-end verification.

### Bambu Connect

The regular studio and static build use [Bambu Connect](https://wiki.bambulab.com/en/software/bambu-connect)
on Windows or macOS. In the cloud-enabled studio, select **Bambu Connect**. Save the print
file and keep its suggested name. After the download finishes, paste its absolute local folder
path and choose **Open Bambu Connect**, or import the file in Connect yourself. Browsers hide
the download location. The folder path stays in the page and the local app link. Connect handles
its own sign-in, printer selection, filament mapping, network identity and final confirmation.
Thin Slice gets no success callback.

For a headless host, `await studio.slice(0)` then `await studio.preparePrint(0)` returns the
print copy as bytes. Save it with a `.gcode.3mf` suffix. If your host knows the absolute local
path, `bambuConnectUrl(path)` from the client builds the [import link](https://wiki.bambulab.com/en/software/third-party-integration)
for a user click. The headless API cannot start a printer unattended.

## Serving

Slicing uses threads, so send `Document-Isolation-Policy: isolate-and-credentialless` with everything
under `dist/app/`. That isolates the studio's frame alone; the page around it is unaffected.
If you also send `Cross-Origin-Embedder-Policy`, send it with an `engine` of your own too.
`dist/app/source.tar.gz` is this repository's source at the built commit: keep it reachable.

## What works, and what does not yet

Works: STL, OBJ and 3MF files, opened together in any mix, from a zip or a dropped folder; all bundled printers, processes and filaments; plates, arranging,
move, rotate, scale; modifiers, cut-outs, support blockers and enforcers; painting colours, supports,
seams and fuzzy skin with a brush or by face; cutting; raised and cut-in text; measuring; settings per
project, object, part, height range and filament; slicing in the browser; toolpath preview; saving
projects and print files. Painting and filament changes survive a round trip through desktop files. A
project for a printer it does not know keeps its plates and places when they fit the one chosen. A
slice that fails says why. All of it but measuring works headless too.

Not yet: STEP files, variable layer height by hand, connectors and tilted planes when cutting, fonts
for text, editing existing printer presets, saving process presets, thumbnails, calibration prints, and
cloud printing with multiple filaments or nozzles.

Files are read with limits (500 MB unpacked, 10 million faces, 2,000 parts), since they can come from
anyone.

## Checks

```bash
pnpm typecheck
pnpm test           # includes real slices
pnpm test:browser   # drives the studio in Chromium
pnpm package        # dist/ and a .tgz, from a clean commit
```

Licensed under the GNU AGPL-3.0 or later, except `src/client/`, which is MIT. See `LICENSE` and `NOTICE.md`.
