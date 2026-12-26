# Interactive guide

**English** · [简体中文](README.zh-CN.md)　[Project home](../../README.md)

Open [index.html](index.html) in a browser from a local checkout. GitHub file previews display source. The guide opens in Simplified Chinese. Select **English** in the header at any time. Switching languages keeps your scenario, depot checkpoint and reservation choice. The architecture diagram, captions and accessibility labels follow the selected language.

## First visit

1. Choose banking, social media, retail or payments. Compare a fixed rule with observed gateway admissions on the same demand.
2. Inspect final receipts for reports and broadcasts. Follow two depots through three checkpoints and reconcile stock with delivery outcomes.
3. Enlarge the architecture diagram to see who can enforce restrictions and who checks recovery.
4. Select **Job never arrives** to see the cost of reserving capacity for a missing job.
5. In the offline comparison, check how much risky work still passes and how much legitimate work remains unserved after adding business checks for refunds, broadcasts and reports.

Append `?lang=en` or `?lang=zh` to open a specific language. In browsers that allow address updates, reload or copy the current URL to restore your choices. A local file keeps those choices after the `#`. If you send the file to another reader, include the same URL suffix to reproduce your view. The guide uses no accounts, cookies or local storage.

## Single-file version

```sh
npm run tour
```

Open `reports/containment-tour.html`. This build uses Node built-ins only. The resulting document embeds both diagrams, both illustrations, styles, result data and scripts. No running service or credentials are needed. The page makes no API calls. The footer contains a link to the repository.

## Reading the figures

The [restore drill](../restore.md) describes the incident on each primary scope. The [disruption run](../resilience.md) compares the neighboring scope under the same 36 rounds of demand. The fixed rule is a calculation, while the gateway measures actual local commits. The four domains use different native units. [Reserved capacity](../reservations.md) uses a separate set of 16 paired experiments. Its arrival and absence cases count different kinds of legitimate demand.

The [distribution exercise](../delivery.md) counts jobs. A commit can precede a conflicting receipt. The [logistics drill](../logistics.md) shows the stock recorded after restart, after reconciling scans and after one depot resumed dispatch. The chart rescales to the number of parcels received at each checkpoint. The four-domain comparison stays separate. [Offline outcomes](../outcomes.md) and the [business comparison](../business-comparison.md) can also be run independently without changing gateway settings.

The [Cora icon](../../public/mark.svg) is shared with the console and both project introductions. The single-file build embeds it, including the browser tab icon. The editable vector drawing follows an original AI-generated mascot concept. Both illustrations are original AI-generated images. The [English diagram](architecture.svg) and [Chinese diagram](architecture.zh-CN.svg) are editable SVGs. The [console screenshot](console.png) shows the local read-only UI with synthetic data.

## Refresh and verify

With dependencies installed, use an isolated checkout and a UTF-8 shell.

```sh
npm run --silent resilience > reports/disruption.json
npm run --silent reserve:compare > reports/reservations.json
npm run --silent restore-drill > reports/restore.json
npm run --silent delivery-drill > reports/delivery.json
npm run --silent logistics-drill > reports/logistics.json
node tools/tour-results.ts check reports/disruption.json reports/reservations.json reports/restore.json reports/delivery.json reports/logistics.json
```

Run `npm run tour` first to create the reports directory. The integration job checks these numbers using its own fresh outputs. It excludes timings, credentials and identifiers of individual jobs. For an intentional update, inspect the source reports first, run the same command with `write` in place of `check`, review [results.js](results.js) and the accompanying text, then rebuild the guide.

[Project home](../../README.md) · [中文导览](README.zh-CN.md)
