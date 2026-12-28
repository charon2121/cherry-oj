# 后端技术基线

## 1. 设计目标

按[系统架构](./architecture.md)保持一个 Java 应用入口，业务模块独占写入责任。
同进程同步请求通过接口完成，耗时判题、自动出题与助手执行步骤通过持久化通知触发。业务模块之间不共享 Mapper。

## 2. 总体技术栈

### 2.1 服务与数据

JDK 21、Spring Boot 4.1、Spring MVC、Spring Security 与 Spring Session Redis 负责 HTTP 和登录会话。
一个 MySQL 8.4 业务库使用 MyBatis 和 Flyway。RabbitMQ 4.2 通过独立 quorum 队列推送任务。
具体构建版本见[工具链](../apps/server/TOOLCHAIN.md)，配置见[后端配置](../apps/server/CONFIGURATION.md)。

## 3. 模块边界

| 模块 | 写入与校验职责 |
|---|---|
| account-module | 账号、密码、会话与账号审计 |
| problem-module | 题目、语言、测试文件、题包、出题作业及管理员审核，助手修改公开题面的记录与撤销 |
| submission-module | 源码、冻结输入、幂等请求、历史与题目进度 |
| judging-module | 节点租约、容量、限制推导、标定、就绪、判题任务与尝试 |
| agent-module | 管理员的模型目录、默认连接与 Bot 绑定，会话和执行步骤，模型上下文、工具授权、执行模式、题目范围、预算、审批、产物、记忆与触发器 |
| task-support | 任务 Outbox、Spring 事务完成通知、路由确认、消费及恢复定时器 |
| common | 跨模块共享的契约、失败类型、JSON、文本校验、UUIDv7 和响应限长读取，无业务表 |
| cherry-server | 浏览器与节点 HTTP 入口、身份检查、请求日志、Flyway 迁移、配置装配、跨模块协调及事务 |

模块间通过[公共库](../apps/server/TOOLCHAIN.md#模块化单体的构建边界)里的 `contract.judging` 类型传递题目快照、限制、就绪结论与[冻结输入](../contracts/judge-input.schema.json)。
公开就绪查询只取语言、结论与检查项。判题完成时只向提交模块交付 `FormalResult` 摘要，
逐点输入、输出和差异留在判题侧。冻结输入写入和读回时都要验证限制来源及推导依据。

## 4. API、鉴权与身份传递

浏览器按 [Web API](../contracts/web-api.openapi.json)访问单体。入口从会话取得用户，对写入检查 CSRF 和契约要求的预期账号。
[AI 助手](./protocols/agent.md)的读取与 SSE 也必须核对页面绑定的账号。
账号状态和会话有效性由账号模块核对。经校验的身份随进程内调用传递，授权在业务操作处复核。
节点[注册和心跳](../contracts/judge-node.schema.json)由独立令牌保护。Go 判题和构建器地址仅在可信网络内使用。
浏览器与节点各用自己的鉴权链和错误响应格式。业务模块传递失败原因和业务错误码，由应用入口映射到 HTTP 状态码。
测试数据上传在入口提取文件大小和内容流的读取方法，题目模块校验大小、题目状态与数据基线后才读取 ZIP。

## 5. 数据访问与 MySQL

[表归属](./data-model.md#业务模块的数据边界)决定写入方。跨模块事务由应用层协调，同一数据源提交业务行和通知。
不在持锁事务中等待程序执行或消息确认。数据库的锁、约束和到期规则见[物理模型](./database-design.md)。

## 6. 标识与幂等

任务、提交、事件和执行尝试分开标识。同一用户的相同幂等键与请求摘要只对应一笔提交。内容冲突返回 409。
重放不得重新查询当前题目生成不同的冻结输入。Trace 与请求 ID 只作诊断，不参与业务幂等。

## 7. 任务通知与可靠交付

[任务消息](./protocols/task-messages.md)只传版本、事件编号、种类、任务编号及尝试号。
Spring 事务完成回调将事件编号交给异步发布方，按[恢复规则](./database-design.md#无轮询交付)核实主库状态。
发布时使用 mandatory 和发布确认。消费者收到推送后复核持久状态，
只在结果或后续安排落库后确认。启动、重连时核对积压，按任务到期时间恢复，禁止周期扫表领取任务。

## 8. 提交判题可靠性模型

正式提交受理时冻结限制、执行预算与测试数据指纹，首次创建返回 201，幂等重放返回 200。
判题模块只在[期限](./protocols/limits.md#41-正式判题预算与任务期限)和可用容量内派发，
旧租约的迟到结果不能覆盖后续尝试。程序判定与平台故障分开处理。重试按原指纹读取，找不到数据不得改用当前目录。
[自测](./protocols/custom-run.md)同步处理，独立限流，不写入提交历史。

## 9. 测试策略

从 [Java 构建](../apps/server/README.md)执行模块测试和真实 HTTP 集成测试。
[隔离栈](../scripts/e2e.py)验证故障与判题。[发布工具](../deploy/app/README.md)验证归档、切换与恢复。
原生 Linux 节点按 [Benchmark 协议](./protocols/benchmark.md)单独验收。
