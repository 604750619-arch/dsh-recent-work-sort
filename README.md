# 最近工作排序

[English](README.en.md)

为 DeepSeek Harness 桌面侧栏增加「最近工作」排序。开启后，开始执行新一轮的会话会在所属工作区内上浮，树形视图也会按工作时间排列同级工作区。

## 兼容性

| 环境 | 状态 |
| --- | --- |
| macOS 桌面版 `0.3.0-rc.5` | 首版验收目标 |
| 其他宿主版本 | 超出此包声明的版本范围 |
| Windows、Linux、Web | 未纳入首版验收 |

`0.1.0` 是本地测试包。完成隔离桌面的安装、禁用、卸载和故障恢复验收后，再评估社区发布。

这个版本依赖 rc.5 的内部侧栏注册结构，在内存中扩展官方侧栏条目并沿用其状态与子插槽。该接口可能随宿主升级变化，所以安装清单精确锁定 rc.5。源码基线为 [`42235f1`](https://github.com/deepseek-ai/deepseek-harness/commit/42235f1263a2e7bd2e07617d27f498dcbb77a261)。

## 在隔离桌面安装

在独立 macOS 用户或虚拟机中，打开匹配版本的官方桌面应用，将 `.tgz` 放在测试环境中。在「插件 → 添加插件 → 安装第三方插件」的「包名或地址」中输入该文件的绝对路径，确认安装，并按应用提示重启。

使用桌面应用提供的 `dsh` 命令也可安装。先打开过应用以初始化 Desktop profile，再将应用完全退出。将示例路径替换为实际文件。

```sh
dsh plugin --profile desktop add '/absolute/path/to/dsh-recent-work-sort-0.1.0.tgz'
dsh plugin --profile desktop list
```

安装后检查插件列表中的「最近工作排序」，然后在侧栏选择「视图选项 → 排序方式 → 最近工作」。[rc.5 桌面版插件管理说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/apps/desktop/README.zh.md)

## 排序行为

- 会话实际执行新一轮的首个步骤时更新时间。人工发送和自动触发采用相同规则。只打开会话、编辑草稿、排队、执行后续步骤、完成及标记已读均沿用原有工作时间。
- 树形视图沿既有层级汇总时间，保留父子关系和折叠状态。平铺视图按会话排序。已归档、独立子代理和支线会话的活动不用于抬高工作区。
- 搜索、置顶分区和手动顺序保留。切回「手动排序」即可继续拖拽。尚无工作时间投影的会话沿用基线顺序，等宿主现有加载或执行流程提供该时间。

Host 通过 DSH 现有的会话投影服务记录首步时间，Client 从该服务接收时间并在本机保留排序选项。插件无需密钥或单独的外部服务。新投影使用独立键，首次使用时由宿主现有流程填充自己的缓存。曾用过开发版的会话，也要等这份缓存取得工作时间后才能按该时间排序。

## 禁用、卸载和恢复

在应用的「插件」页找到这个组合包并禁用，按应用提示应用变更或重启。也可以完全退出桌面应用，从同一隔离环境卸载，再重新打开应用。

```sh
dsh plugin --profile desktop remove dsh-recent-work-sort
```

检查官方侧栏与原有排序项，并确认仍能打开先前的测试会话。曾使用过开发期手动覆盖的环境，应通过当初的备份和回滚流程恢复官方组件后，再进行单独的迁移验收。

## 构建与打包

```sh
npm ci
npm run build
npm test
npm pack --dry-run
npm pack
```

分发构建后的 `.tgz`。包的安装入口使用 [DSH Bundle 机制](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/docs/user/develop/basic/publish.zh.md)，安装只需现有的桌面插件管理流程。源码仓库内的 `docs/community-submission.md` 提供社区目录投稿草稿。

## 许可

本项目是独立插件。由 DeepSeek Harness `0.3.0-rc.5` 源码衍生的部分保留原 MIT 版权声明和许可文本。见 [LICENSE](LICENSE) 及 [上游版本](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.5)。
