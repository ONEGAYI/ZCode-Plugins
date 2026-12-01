---
name: configuration
description: 配置 ZCode 会话 MCP 的数据库、网关、授权目录和工件 GitLab 查询，或接入源码客户端；不重复注册原生服务。
---

# 会话 MCP 配置

原生根为 `${ZCODE_SKILL_DIR}/../..`；源码模式沿用已确定的根。先读[路径与配置](../paths.md)。

原生模式编辑 dataPath/config.json，保留未变字段；JSON 无效明确报错。按需设置 indexDbPath、sessionDbPath、artifactDbPath、gatewayConfigPath、authDataDir。.mcp.json 已注册服务，同步工件 Hook 也读这份配置；不再追加另一个服务或重复 Hook，个人配置不写入版本缓存。

默认数据库和网关位置有效时不新增路径设置。自定义 gatewayConfigPath 与命名插件指向同一公共文件，不把 control_token 或远控链接放入配置、args/env 或聊天。

源码接入默认用 ~/.zcode/cli/config.json；用户明确只针对工作区时用 .zcode/config.json。先解析已有文件，只合并本服务，保留 Hook、模型、其他服务和既有有效参数：

```json
{
  "mcp": {
    "servers": {
      "suian-zcode-app": {
        "type": "stdio",
        "enabled": true,
        "command": "{{node_exe}}",
        "args": ["{{plugin_root}}/cli.mjs"]
      }
    }
  }
}
```

node_exe 用实际 Node.js 24+ 的绝对路径。安装启用时移除本服务旧 enable 字段，残留 false 会停用服务。mcp.config.example.json 的 mcpServers 形状用于兼容客户端，不整段粘进 ZCode 原生 config；同作用域原生配置优先，排障先固定生效文件。

改配置后核对实际服务名和连接。既有会话可能持有旧子进程，生效与升级见[setup](../setup/SKILL.md)，不宣称文件更新已改变运行中工具。

## 查询 GitLab MR

将 MR 登记为 `kind: pr`。让 ZCode 的启动环境能在 PATH 找到 `glab`，并用有项目读取权限的账号[登录对应实例](https://docs.gitlab.com/cli/auth/login/)：

```powershell
glab auth login --hostname "{{gitlab_host}}"
```

`gitlab.com` 无需插件配置。自建实例在本插件的 `dataPath/config.json` 中合并以下字段，保留原有配置：

```json
{
  "gitlabHosts": ["gitlab.example.org"]
}
```

域名精确匹配，不填协议、端口或凭证。若 GitLab 部署在 `https://gitlab.example.org/apps/gitlab`，把该项写成 `gitlab.example.org/apps/gitlab`，与 [`glab` 对该实例设置的 `subfolder`](https://docs.gitlab.com/cli/config/#synopsis) 一致。每个域名只填一个部署位置。

MR 链接的网页端口应省略或使用协议默认值（HTTPS 443、HTTP 80）。例如带 `:8443` 的 HTTPS 链接仍可打开，但面板不查询或显示状态。API 端口等连接参数仍由 `glab` 管理。

修改后新开会话让 MCP 重新读取，再打开工件面板。配置格式有误时仅停用自建实例查询，GitHub、`gitlab.com` 和其他 MCP 工具照常使用。无法查询的 MR 仍可用链接打开。
