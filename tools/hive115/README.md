# hive115

HDHive -> 115 的本地自动转存工具原型。

目标是把高 token 的视觉操作压缩成稳定 CLI：

1. 默认通过 HDHive Web 会话搜索、列资源、按规则选最优资源、提取/解锁资源链接。
2. 通过 115 Cookie 凭证直接调用网页 / App 接口完成分享转存。
3. 凭证只存 macOS Keychain，不打印 token/cookie。

## 安装

```bash
cd /path/to/hive115
npm install
npm link
```

## HDHive Web 登录

```bash
hive115 hdhive-web login-cdp
hive115 hdhive-web status --check
```

`login-cdp` 会打开一个使用 `~/.config/hive115/hdhive-browser-profile` 的普通 Chrome 窗口，并通过本机 `127.0.0.1:7116` 轮询登录态。你在该窗口完成 Telegram 登录后，CLI 会在 `/api/public/auth/refresh` 确认有效后，把 `token/refresh_token/csrf_access_token` 保存到 macOS Keychain。

这个 profile 是固定的 HDHive/Telegram 登录恢复通道，不是一次性临时 profile。建议第一次在这个窗口里完整登录 Telegram；以后 HDHive 登录态过期时，再运行 `hive115 hdhive-web login-cdp`，通常只需要在同一个专用窗口里点击 `Log in as ...`，不需要重新走手机号和验证码。主执行路径仍然是 Keychain 里的 Cookie，日常转存不依赖浏览器窗口保持打开。

资源详情页提链使用同样的普通 Chrome + 本机 CDP 方式，避免 headless 环境触发 HDHive 异常页；资源列表解析仍尽量走 HTTP 页面数据。如果 HDHive / Cloudflare 阻断 Node 直连请求，CLI 会自动回退到这个固定 profile 进行浏览器内解析，不走视觉识别。

注意：同一个 HDHive 专用 profile 不能同时被多个命令打开。CLI 会用 `~/.config/hive115/locks` 下的 lock 文件阻止并发使用；如果提示 profile 正在使用，关闭对应专用 Chrome 窗口或等上一个命令结束。

## HDHive OpenAPI 备用配置

```bash
hive115 config set \
  --hdhive-client-id app_xxx \
  --hdhive-app-secret 'app-secret'

hive115 auth hdhive-url
hive115 auth hdhive-login
hive115 auth hdhive-exchange --code 'callback-code'
```

OpenAPI 当前只作为备用路径。`hdhive-login` 会在 `http://127.0.0.1:7115/callback` 启动本地回调监听并打开浏览器完成授权；回调地址必须和 HDHive 应用后台登记值一致。

检查当前公网出口 IP：

```bash
hive115 auth public-ip
```

## 115 首次登录

```bash
hive115 115 login
```

该命令会打开一个独立 Chrome profile，用 115 App 或微信扫码登录一次即可。
扫码确认后 CLI 会提取 `UID/CID/SEID/KID` 这组长期 Cookie 并写入 macOS Keychain。
后续 `hive115 115 list` 和 `hive115 115 receive` 不再依赖浏览器 profile 是否保持登录。

检查状态：

```bash
hive115 115 status
hive115 115 status --check
```

`status` 只检查 Keychain 里是否有必要 Cookie；`status --check` 会真实请求一次 115 目录接口。`hive115 transfer` 在解锁 HDHive 资源前也会自动执行这类 115 预检，避免 HDHive 已经解锁但 115 登录态失效导致接收失败。

## 常用流程

先 dry run 看选择：

```bash
hive115 transfer "楚门的世界" --type movie --dry-run
```

确认后执行：

```bash
hive115 transfer "楚门的世界" --type movie
```

如果还没有配置 115 目标目录 cid，先设置：

```bash
hive115 config set --115-movie-cid '<电影目录cid>' --115-tv-cid '<电视剧目录cid>'
```

打包 skill 的 bootstrap 会优先自动识别根目录里的 `电影` / `电视剧`，识别不到时会尝试创建这两个根目录；仍失败时才让用户从根目录列表选择或手动输入 cid。

## 当前状态

当前主流程已切到非官方 HDHive Web 会话路径。已验证 `hive115 transfer "truman show" --type movie` 可以完成：

- TMDB 搜索到《楚门的世界》。
- HDHive Web 页面数据解析出 115 资源。
- 选择 4K / DoVi HDR10 / 蓝光原盘 ISO / 简繁中与简英字幕 / 60.16G 资源。
- 通过普通 Chrome + CDP 从 HDHive 资源页提取 115 分享链接。
- 转存到 115 配置的电影目录。

HDHive OpenAPI 链路已经按官方文档实现，但当前只作为备用路径。OpenAPI app id、app secret、出口 IP 与账号/机器相关，迁移到新机器后需要重新按 HDHive 后台状态配置；运行前可用 `hive115 auth public-ip` 复核当前公网出口。

115 侧已验证：

- 115 分享 `snap` 接口可通过网页公开链路读取分享内容。
- 115 网页二维码登录态关闭浏览器后可能丢失，但扫码时可提取长期 Cookie；现在 CLI 已改为把这组 Cookie 存入 macOS Keychain。
- `hive115 115 status --check` 会用 Keychain Cookie 实际访问 115 目录；转存流程也会在 HDHive 解锁前做同样预检。
- `list` 走 `aps.115.com/natsort/files.php`；`receive` 会先尝试一个兼容接收接口，失败时回退到 `webapi.115.com/share/receive`。如果最终接收成功，正常输出不再展示中间接口失败；需要排障时可在单独 `hive115 115 receive ... --debug` 中查看。
