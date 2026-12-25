# 社区目录投稿草稿

这份草稿供维护者审核。完成 [兼容性及验收](../README.md#兼容性) 后，再确定公开仓库所有者、仓库名和发布标签。

## 分发方式

计划用独立 GitHub 仓库维护源码，通过固定版本的 GitHub Release 提供预构建 `.tgz`。仓库应公开、添加 `dsh-plugin` topic、创建满 1 天，根 `package.json` 保留 `dsh.bundle` 声明。GitHub Release 独立于可选的 npm 发布。如启用 npm 分发，填写清单的 `repository` 并使其指向同一个公开仓库。[收录规则](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md) · [dsh-market 发布指南](https://dshmarket.com/zh/guides/publish-a-plugin/)

2026-12-25 查询 npm 公共 registry 时，`dsh-recent-work-sort` 返回 404。正式公开前请再查一次，并核对实际账号下的 GitHub 仓库名。

## 单文件目录条目

路径使用 `data/plugins/OWNER__REPO.yml`。提交前替换 `OWNER` 和 `REPO`，并核对下例中的 `v0.1.0` 与发行附件名是否和实际 Release 相同。确认链接可公开下载。

```yaml
url: https://github.com/OWNER/REPO
name: OWNER/REPO
category: ui
description:
  en: Adds a Recent work sort option to the desktop workspace sidebar, based on when sessions start a new turn.
  zh: 为桌面工作区侧栏增加「最近工作」排序，按会话新一轮开始执行的时间排列。
tarball: https://github.com/OWNER/REPO/releases/download/v0.1.0/dsh-recent-work-sort-0.1.0.tgz
```

如果需要为市场卡片提供图标，在条目中加 `icon`，填写 GitHub 托管的 PNG、JPEG 或 WebP 链接。需要截图时，在插件仓库的 `package.json` 旁放置 `screenshots.json`，引用 1 到 8 张用合成会话生成的图片。收录 PR 只新增上面的 YAML 文件，目录 README 由社区仓库自动生成。PR 需通过自动校验和维护者审核。[目录字段和审核要求](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)
