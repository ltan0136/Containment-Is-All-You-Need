# 实验导览 · Interactive guide

下载仓库后直接打开 [index.html](index.html)。在 GitHub 文件预览中只会看到源代码。切换业务场景，核对银行与社交回执，再在仓储快递区切换三个时点。选择“未到达”可查看预留成本，点按结构图可放大。页面默认中文，右上角可切换英文。导览只读取随仓库提供的合成结果，无需令牌。

Open [index.html](index.html) in your browser from a local checkout. Use the top-right language control for English, or add `?lang=en` to the local URL. Select a scenario, inspect delivery evidence, follow the two depots through a restart, enlarge the diagram or compare a scheduled job with a missed one. GitHub file previews display source.

## Single-file version

```sh
npm run tour
```

Open `reports/containment-tour.html`. This build uses Node built-ins only. The resulting document embeds both diagrams, both illustrations, styles, result data and scripts. No running service or credentials are needed. The page makes no API calls. The footer contains a link to the repository.

## Reading the figures

The [restore drill](../restore.md) describes the incident on each primary scope. The [disruption run](../resilience.md) compares the neighboring scope under the same 36 rounds of demand. The fixed rule is a calculation, while the gateway measures actual local commits. The four domains use different native units. [Reserved capacity](../reservations.md) uses a separate set of 16 paired experiments. Its arrival and absence cases count different kinds of legitimate demand.

The [distribution exercise](../delivery.md) counts jobs. A commit can precede a conflicting receipt. The [logistics drill](../logistics.md) shows the stock recorded after restart, after reconciling scans and after one depot resumed dispatch. The chart rescales to the number of parcels received at each checkpoint. Neither study changes the first four-domain comparison.

Both illustrations are original AI-generated images. The [English diagram](architecture.svg) and [Chinese diagram](architecture.zh-CN.svg) are editable SVGs. The [console screenshot](console.png) shows the local read-only UI with synthetic data.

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

[返回中文首页](../../README.zh-CN.md) · [Project home](../../README.md)
