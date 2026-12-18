# omp-allinone

OMP 插件集合，按功能提供三个独立入口。

- `token-meter`：在 TUI 中显示主会话与子代理的实时 token 速率、P95 和趋势。
- `transcript-ui`：紧凑工具摘要、原生 diff 保留、markdown 增强和可配置会话显示。
- `script-sandbox`：在 QuickJS 沙箱中用 JavaScript 编排 OMP 工具，复用 Pi codemode 运行时。

## 安装

```powershell
omp plugin install .
```

本地路径安装会链接到当前工作区，修改源码后重启 OMP 生效。

## 命令

```text
/display on|compact|off|status
/display markdown on|off
/display exclude <tool>
/display include <tool>

/script status
/script tools
/script clear-store
```

`transcript-ui` 的配置保存在 `~/.omp/agent/omp-allinone/display.json`。

`script-sandbox` 通过 OMP `eval` 工具选择 `runtime: "quickjs"` 调用。`language: "js"` 使用 JavaScript，默认仍指向 OMP 原生 Bun 内核：

```json
{
  "language": "js",
  "runtime": "quickjs",
  "code": "const source = await tools.read({ path: 'package.json' }); return JSON.parse(source).name;"
}
```

脚本只能访问注入的 `tools`、发现函数、`text`、`image`、`console` 和 `store/load`，不能直接访问文件系统、网络、`process`、`require` 或定时器。嵌套工具调用仍经过 OMP 的审批与执行链。

## 验证

```powershell
bun run verify
```
