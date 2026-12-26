# Containment Is All You Need

**v1.1.0 · 自主网络防御实验系统**　[English](README.md)　[威胁模型](docs/threat-model.md)　[验收方法](docs/verification.md)　[安全边界](SECURITY.md)

门店开始大量导出会员资料，总部控制服务又突然失联。能否让收银继续运行，限制还在发生的导出，并在恢复前拿到可信的业务凭证？

这套系统把限制放在业务网关的写入事务里。网关按门店、商户、账号或报表台限制敏感操作，检测和控制服务离线后仍然执行。恢复需要网关本地记录、独立账本凭证、两份角色签名和可回滚的试运行。模型只能申请短时收紧额度，默认关闭。

所有业务数据均为合成数据。实验使用真实的 HTTP、进程、SQLite 和容器。v1.0.0 是三个研究阶段的可复现版本。请勿接入真实支付、客户资料或生产网络。

![只读工作台展示八个业务范围的最低营业目标、三处事件限制、一处人工接管与当前额度](docs/inventory.png)

*合成业务演练中的只读工作台。目标和实际用量分开显示，账本在线仅表示进程可以访问。*

## 先跑一组完整验收

用 Node.js **24.24.0** 和 npm，在项目根目录运行以下命令。无需预先启动服务或配置模型账号。

```sh
npm ci --ignore-scripts
npm run doctor
npm run check
npm run resilience
npm run restore-drill
```

[恢复演习](docs/restore.md)用隔离副本重新启动四个服务，复核重复退款、银行报表外发差异、积压群发告警和接管前的审批。命令只接受自己创建的合成数据。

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

## 三个阶段如何复现

| 阶段 | 验证目标 | 入口 |
| --- | --- | --- |
| 1 · 确定性防御 | 对照无防御、全面停业、固定规则和真实网关。核对累计影响、误伤、审批负担和恢复权限 | [防御评测](docs/evaluation.md) `npm run evaluate`、[连续营业](docs/verification.md) `npm run continuity`、[案例](docs/case-study.md) `npm run case-study` |
| 2 · 研判与有限自治 | 本地随机森林只读取数值汇总。预测风险与干预代价，用同一批请求比较单智能体和双智能体 | [预测评测](docs/analysis.md) `npm run benchmark`、[策略对照](docs/agent-comparison.md) `npm run compare`、[可选限流](docs/autonomy.md) |
| 3 · 持续受扰与可信恢复 | 三个本地站点独立执行、交叉核实压力信号，在断网期间暂存业务，直接接管并核验恢复 | [站点联防](docs/federation.md) `npm run federation`、[断网暂存](docs/degraded-service.md)、[接管](docs/takeover.md)、[加长演练](docs/resilience.md) `npm run resilience -- 120` |

- `npm run replay` 只分类 7 条合成 Wazuh 记录。`npm run demo` 发出实际请求，触发限制，停止控制进程并重启网关。检测规则在同一范围、同一业务编号的 15 秒窗口中看到第 3 笔敏感操作后触发，先前已提交的操作仍计入影响。
- [Linux 容器演练](docs/compose.md)隔离服务目录与复核密钥。另一套[遥测演练](docs/telemetry.md)实际运行 Wazuh Agent、Manager 和 OpenTelemetry Collector。GitHub Actions 同时检查 Rego 策略与固定版本 OPA 重建的 Wasm。
- 384 个留出样本中，网关按当前条件筛选后，单智能体与双智能体各有 7 次正常样本符合限流条件，识别的风险样本分别为 17 和 12。没有证据支持默认启用。即使主动开启，也仅能对指定范围的敏感操作每分钟收紧一次，每次 15 秒。

## 查看业务与事件

第一个终端运行 `npm start`。第二个终端在同一目录运行以下命令。

```sh
npm run example
npm run operator -- viewer
```

打开[本机只读工作台](http://127.0.0.1:8410/)，粘贴观察员令牌。展开“营业目标与当前限制”，可查看八个业务范围的用量、人工接管、临时限流和网关可读状态。营业目标需要单独跑演练验收。查看事件时间线时可导出不含原始签名的 JSON。

[支付案例截图](docs/console.png)展示了另一种状态。账务差额已通过独立凭证补齐，批量退款仍等待复核。

1. 根据 `example` 的输出检查事件版本、原始回执与累计影响量，再分别执行安全和业务复核命令。[复核工具](docs/reviews.md)会在签名前直接向网关和[独立账本](docs/witness.md)核对。两票缺一不可，审批窗口为五分钟。
2. `npm run operator -- assets` 查看各范围依赖。控制服务失联时可用 `npm run operator -- budget store-A17` 直接读取网关。`npm run advise -- store-A17` 只做研判。
3. 用 Ctrl+C 停止服务。`.guard/` 含私钥、令牌和持久状态，禁止上传。升级前[停机备份](docs/ingress-and-recovery.md#upgrading-the-local-lab)。不得通过删除数据库解除限制或转发服务端口。

### 使用边界

单机演练依赖可信网关、主机、时钟、登记的账本和复核密钥。真实业务中的结算、授权、披露撤回、跨主机容灾和多人独立保管密钥仍需另行验证。[架构](docs/architecture.md) · [接口](docs/api.md) · [用量与迁移](docs/local-limits.md) · [运维](docs/operations.md) · [告警与恢复](docs/ingress-and-recovery.md)

项目尚未为原创代码选择开源许可证。第三方组件声明见 [NOTICE](NOTICE)。
