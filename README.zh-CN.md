<h1 align="center">
  <img src="public/mark.svg" width="112" height="112" alt="穿山甲 Cora 扶着刻有字母 C 的盾牌"><br>
  Containment Is All You Need
</h1>

<p align="center"><strong>隔离风险，守住核心业务。</strong></p>

[English](README.md) · **简体中文**

**v1.8.0 · 企业自主防御与持续运行系统**　[发展路线与验收标准](docs/enterprise.zh-CN.md) · [威胁模型](docs/threat-model.md) · [安全边界](SECURITY.md)

**总部失联后，门店还在收银吗？哪些订单只是暂存，哪些限制确实生效，谁还能安全地恢复服务？**

项目面向持续攻击和部分系统失陷下的业务连续性。目标是保住指定的核心服务，把敏感操作的累计损害限制在可控范围，并让可信人员始终能接管。当前是使用合成数据的单机实验系统，尚未验证主机失陷后的独立恢复。

![门店和银行通过业务网关处理请求。绿色通道继续营业，橙色支路暂停外发。](docs/tour/continuity.jpg)

| 要保住的能力 | 现有机制 | 仍待验证 |
| --- | --- | --- |
| 持续交付 | 网关按笔提交，业务端可限量暂存。暂存不计作完成 | 持续负载下的最长中断和真实业务时限 |
| 自主防御 | 本地额度和已有暂停在控制器失联时继续生效。模型默认关闭 | 新风险出现时能否及时减损，并控制误伤 |
| 可信控制 | 人工接管、独立账本、双人复核、回滚试验和状态回读 | 控制器失信时由独立管理的恢复方安全交还控制权 |

**失联时查运行记录**　在本地启动 `npm start` 后，另开终端运行 [`npm run status -- --zh`](docs/status.zh-CN.md)，查看网关近期核心提交和实际执行的限制。[Compose 环境](docs/compose.md)下运行 `docker compose run --rm --no-deps status --zh`，还能看到业务端的暂存、待复核和最长等待时间。无证据时显示未知。查询无需控制器在线，也不需要写权限。

**业务方实际等了多久？**　运行 [`npm run service:drill`](docs/enterprise.zh-CN.md#核对完整等待时间)，核对五类业务共 40 笔请求从提交到最终确认的用时。业务超时、恢复后补记过慢和证据缺失会分别列出，并标明应由哪一方复核。

[系统架构](docs/architecture.md) · [已有验收证据](docs/verification.md) · [交互导览](docs/tour/README.zh-CN.md) · [恢复演习](docs/restore.md)

### 无需启动服务即可浏览

下载项目后，用浏览器打开[交互导览](docs/tour/index.html)。页面默认中文，顶部可随时切换 **简体中文 / English**。切换时保留业务场景、仓库时点和预留选项，结构图与说明也会一起切换。运行 `npm run tour` 可在 `reports/containment-tour.html` 生成[单文件导览](docs/tour/README.zh-CN.md)，离线打开即可，无需令牌。

<a name="guide-verify"></a>

## 复核当前能力与代价

[English ↗](README.md#guide-verify)

用 Node.js **24.24.0** 和 npm，在项目根目录运行以下命令。无需预先启动服务或配置模型账号。

```sh
npm ci --ignore-scripts
npm run doctor
npm run check
npm run resilience
npm run restore-drill
```

[恢复演习](docs/restore.md)用隔离副本重新启动四个服务，复核重复退款、银行报表外发差异、积压群发告警和接管前的审批。命令只接受自己创建的合成数据。

[离线对账](docs/outcomes.md)核对批准内容、网关扣记和独立回执。运行 `npm run reconcile`，可查看为何账本上签收一致的 6 件包裹仍待网关确认。重复回执不会重复计数。

[业务约束对照](docs/business-comparison.md)用 `npm run business:compare` 对同一批请求回放四种策略。分别核对原单余额、收件人与版本、预留额度对风险量和正常业务延误的影响。分次退款只在离线实验中模拟。

[离线自检](docs/doctor.md)默认只检查运行环境和策略。停掉本地四个进程后，可用 `npm run doctor -- --state .guard` 在临时副本上核对暂停状态、人工接管代次、累计用量和待发送的告警。检查通过也可能仍有业务暂停，输出不会解除限制。

[持续受扰演练](docs/resilience.md)覆盖四个行业、八个业务范围。先停掉控制服务、检测器和网关，暂存核心请求并重启业务端。恢复网关后只靠本地限制处理连续请求，中途执行人工接管、交还、拒绝旧审批和重新核验。每个范围独立验收，任一范围未达标都会使命令失败。

默认 36 轮中，288 笔在线核心请求全部完成，另有 32 笔暂存请求在网关恢复后逐笔核对成功。HTTP 202 只表示已暂存。四个已限制范围没有新增风险操作。另四个范围的回放结果如下。

| 业务范围 | 核心业务 | 敏感操作 | 固定规则下的暴露量 | 本地限制下的暴露量 |
| --- | --- | --- | ---: | ---: |
| 门店 B03 | 收银 | 导出会员资料 | 900 行 | 400 行 |
| 商户 M42 | 收款 | 批量退款 | 450,000 分 | 200,000 分 |
| 账号 U91 | 发布 | 群发 | 1,800 人次 | 1,000 人次 |
| 报表台 F11 | 生成报表 | 外发报表 | 72 份 | 20 份 |

固定规则按同一批请求推算，实际网关的结果逐笔核对数据库。表中只统计标注为风险的请求，分别使用各行业原始单位。**另有 8 笔正常敏感操作被拦下，固定规则下为 4 笔。** 样本特意安排在限制生效或累计额度耗尽之后。额度不会随重启或结案清零。以上数字不能推算真实损失或生产可用性。

[预留业务额度](docs/reservations.md)默认关闭。指定客户的任务经过双人签名和独立账本核验后，可从现有额度里预留最多四分之一的窗口用量。暂停、人工接管和临时限额仍然生效。`npm run reserve:compare` 单独复现 16 组配对对照。两边均完成 156 笔核心请求。额度紧张时，预留保住了 4 笔正常任务。若这 4 笔任务都没来，就会挤掉另 4 笔正常任务。

<a name="guide-parcels"></a>

## 网关提交之后，如何核实交付？

[English ↗](README.md#guide-parcels)

[银行与社交外发核验](docs/delivery.md)可按范围启用。银行核对报表版本和收件人，禁止零外发报表被转发。社交账号支持跨活动退订。即使人数相同，替换收件人也需要重新审批。生成报表和发布内容仍能继续。`npm run delivery-drill` 重放两组相同请求。两组都完成 20/20 笔核心业务。严格核验拦住了全部 4 笔有争议的外发。8 笔正常外发中，4 笔最终签收一致，2 笔已提交但回执有冲突，后续 2 笔暂停。

[仓储物流与快递](docs/logistics.md)新增两个仓点。出库前核对库存、承运方、目的地和包裹编号。一处发生交接争议时，另一处仍可独立发货。

![仓库继续收货，橙色闸门前的包裹暂停出库，另一条线路的快递员完成送达](docs/tour/warehouse.jpg)

网关停机时，**14 件包裹还在等揽收确认**。独立账本继续记录揽收与签收。恢复隔离副本后，L01 发现签收目的地不符，暂停新出库。L02 完成独立的事件复核后继续发货。两笔出库请求都重试了一次，重复扣货为零。

| 仓点 | 累计入库 | 在库 | 待揽收 | 运输中 | 已签收 | 交接争议 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| L01 | 80 | 72 | 0 | 0 | 0 | 8 |
| L02 | 80 | 60 | 0 | 0 | 20 | 0 |

每仓的 80 件包括两个初始批次共 40 件、断线暂存后补记的 4 件、在线收货的 36 件。争议包裹不能再次出库。运行 `npm run logistics-drill` 可[复现双仓对账](docs/logistics.md)。演习使用合成包裹和扫描记录。

<a name="guide-stages"></a>

## 三个阶段的现有证据

[English ↗](README.md#guide-stages)

| 阶段 | 验证目标 | 入口 |
| --- | --- | --- |
| 1 · 确定性防御 | 对照无防御、全面停业、固定规则和真实网关。核对累计影响、误伤、审批负担和恢复权限 | [防御评测](docs/evaluation.md) `npm run evaluate`、[连续营业](docs/verification.md) `npm run continuity`、[案例](docs/case-study.md) `npm run case-study` |
| 2 · 研判与有限自治 | 本地随机森林只读取数值汇总。预测风险与干预代价，用同一批请求比较单智能体和双智能体 | [预测评测](docs/analysis.md) `npm run benchmark`、[策略对照](docs/agent-comparison.md) `npm run compare`、[可选限流](docs/autonomy.md) |
| 3 · 持续受扰与可信恢复 | 三个本地站点独立执行、交叉核实压力信号，在断网期间暂存业务，直接接管并核验恢复 | [站点联防](docs/federation.md) `npm run federation`、[断网暂存](docs/degraded-service.md)、[接管](docs/takeover.md)、[加长演练](docs/resilience.md) `npm run resilience -- 120` |

- `npm run replay` 只分类 7 条合成 Wazuh 记录。`npm run demo` 发出实际请求，触发限制，停止控制进程并重启网关。检测规则在同一范围、同一业务编号的 15 秒窗口中看到第 3 笔敏感操作后触发，先前已提交的操作仍计入影响。
- [Linux 容器演练](docs/compose.md)隔离服务目录与复核密钥。另一套[遥测演练](docs/telemetry.md)实际运行 Wazuh Agent、Manager 和 OpenTelemetry Collector。GitHub Actions 同时检查 Rego 策略与固定版本 OPA 重建的 Wasm。
- 384 个留出样本中，网关按当前条件筛选后，单智能体与双智能体各有 7 次正常样本符合限流条件，识别的风险样本分别为 17 和 12。没有证据支持默认启用。即使主动开启，也仅能对指定范围的敏感操作每分钟收紧一次，每次 15 秒。
- [维护任务与低强度风险复评](docs/calibration.md)使用 3,072 个额外合成样本。扩展训练后，符合本地条件的误限流提议从 92 次降至 0 次，风险命中也从 127 次降至 29 次。两种候选方案均未通过复评，在线模型保持不变。运行 `npm run calibration` 可复现。

<a name="guide-architecture"></a>

## 谁能限制，谁能恢复

[English ↗](README.md#guide-architecture)

![网关核验写入，检测器与控制器处理告警。恢复需要独立账本和双人复核，人工接管使用独立通道。](docs/tour/architecture.zh-CN.svg)

检测器读取已提交的业务记录，触发告警前已完成的外发无法撤回。控制器失联后，网关继续执行既有额度和暂停指令。[人工接管](docs/takeover.md)有独立通道。[恢复状态图](docs/architecture.md#recovery)列出了证据冲突、审批过期与试运行失败时的处理方式。

<a name="guide-console"></a>

## 查看业务与事件

[English ↗](README.md#guide-console)

![只读工作台显示十个业务范围、两处事件限制、一处人工接管，以及外发签收不符和仓储交接争议](docs/tour/console.png)

*营业目标、当前限制和已提交用量分开显示。账本在线只表示进程可访问。*

第一个终端运行 `npm start`。第二个终端在同一目录运行以下命令。

```sh
npm run example
npm run operator -- viewer
```

打开[本机只读工作台](http://127.0.0.1:8410/)，粘贴观察员令牌。展开“营业目标与当前限制”，可查看十个业务范围的用量、人工接管、临时限流和网关可读状态。营业目标需要单独跑演练验收。查看事件时间线时可导出不含原始签名的 JSON。

[支付案例截图](docs/console.png)展示了另一种状态。账务差额已通过独立凭证补齐，批量退款仍等待复核。

1. 根据 `example` 的输出检查事件版本、原始回执与累计影响量，再分别执行安全和业务复核命令。[复核工具](docs/reviews.md)会在签名前直接向网关和[独立账本](docs/witness.md)核对。两票缺一不可，审批窗口为五分钟。
2. `npm run operator -- assets` 查看各范围依赖。控制服务失联时可用 `npm run operator -- budget store-A17` 直接读取网关。`npm run advise -- store-A17` 只做研判。
3. 用 Ctrl+C 停止服务。`.guard/` 含私钥、令牌和持久状态，禁止上传。升级前[停机备份](docs/ingress-and-recovery.md#upgrading-the-local-lab)。不得通过删除数据库解除限制或转发服务端口。

<a name="guide-boundaries"></a>

## 使用边界

[English ↗](README.md#guide-boundaries)

单机演练依赖可信网关、主机、时钟、登记的账本和复核密钥。真实业务中的结算、授权、披露撤回、跨主机容灾和多人独立保管密钥仍需另行验证。[架构](docs/architecture.md) · [接口](docs/api.md) · [用量与迁移](docs/local-limits.md) · [运维](docs/operations.md) · [告警与恢复](docs/ingress-and-recovery.md)

### 认识 Cora

[穿山甲 Cora](public/mark.svg) 的名字取自 *core*（核心）的读音。它身上的鳞甲分片防护，盾牌上的 C 同时代表 **Containment（隔离）** 和 **Continuity（持续运行）**。就像门店暂停有风险的导出时，收银台仍能继续营业。

项目尚未为原创代码选择开源许可证。第三方组件声明见 [NOTICE](NOTICE)。
