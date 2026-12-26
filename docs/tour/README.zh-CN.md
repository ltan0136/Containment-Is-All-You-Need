# 交互导览

[English](README.md) · **简体中文**　[返回项目介绍](../../README.zh-CN.md)

下载项目，在本地浏览器打开 [index.html](index.html)。GitHub 文件预览显示的是源代码。页面默认使用简体中文，顶部的 **简体中文 / English** 可随时切换。切换语言时保留选中的业务、仓库时点和预留状态，结构图与图片说明会一起切换。

## 第一次打开

1. 选择银行、社交、门店或支付，查看暂停的动作和继续办理的业务。图表对比同一组请求下的固定规则推算和网关实测。
2. 查看银行报表和社交群发的回执，再到仓储快递切换三个时点，检查两个仓点的库存与签收状态。
3. 放大系统结构图，沿网关、检测器和控制器查看谁能执行限制，谁负责核验恢复。
4. 将预留任务改成“未到达”，观察预留闲置后有多少其他正常任务没能按时办理。
5. 查看离线分析中退款、群发和报表外发的变化。分别比较新增业务核验后仍获准的风险业务和未完成的正常业务。

地址中的 `?lang=en` 可直接打开英文版，`?lang=zh` 打开中文版。浏览器允许更新地址时，刷新或复制当前地址可保留选择。直接打开本地文件时，选择写在 `#` 后面。把单文件发给其他人时，要一并提供地址中的参数才能复现相同选择。页面不使用账号、Cookie 或本地存储。

## 导出单文件

在项目根目录用 Node.js 运行以下命令。

```sh
npm run tour
```

打开 `reports/containment-tour.html`。生成过程只用 Node.js 内置模块，文件包含中英文结构图、两张插图、样式、实验数据和脚本。无需启动业务服务或配置令牌，页面不会请求外部数据。页脚的 GitHub 链接由读者自行打开。

## 数据从哪里来

[恢复演习](../restore.md)展示每个受限范围发生的事件。[持续受扰演习](../resilience.md)在相同的 36 轮请求下比较同类的另一个范围。各业务沿用自己的单位。[预留额度](../reservations.md)来自另外 16 组配对演习，任务到达和缺席时统计的正常业务不同。

[外发核验](../delivery.md)按任务计数，网关提交后仍可能收到冲突回执。[仓储快递演习](../logistics.md)记录网关恢复、核对扫描记录与分仓恢复后的三次库存。每条横条按当时累计入库量绘制。[离线对账](../outcomes.md)和[业务约束对照](../business-comparison.md)可单独运行，结果不会改变网关配置。

[穿山甲 Cora](../../public/mark.svg) 由 AI 生成设计稿，再用可编辑的 SVG 绘制。中英文首页、导览和控制台共用同一份图标，单文件也内嵌了页面和浏览器标签所需的图标。两张插图由 AI 原创生成。[中文结构图](architecture.zh-CN.svg)和[英文结构图](architecture.svg)均可编辑。[工作台截图](console.png)取自本机只读界面，使用合成数据。

## 更新与验证

在独立工作副本中安装依赖，先运行 `npm run tour` 创建输出目录，再使用 UTF-8 终端执行以下命令。

```sh
npm run --silent resilience > reports/disruption.json
npm run --silent reserve:compare > reports/reservations.json
npm run --silent restore-drill > reports/restore.json
npm run --silent delivery-drill > reports/delivery.json
npm run --silent logistics-drill > reports/logistics.json
node tools/tour-results.ts check reports/disruption.json reports/reservations.json reports/restore.json reports/delivery.json reports/logistics.json
```

CI 会用当次演习结果复核导览中的数字。导览省略计时、凭证和单笔任务标识。更新数据时，先核对原始结果，再将末行的 `check` 改为 `write`。审查 [results.js](results.js) 和中英文说明后重新导出。
