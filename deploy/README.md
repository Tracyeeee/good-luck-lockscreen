# Wishly 正式收款部署说明

2026-12-08 当前公开入口：[https://wishly.asia/](https://wishly.asia/)。原 ECS + Cloudflare Tunnel 已接通，DNS 与边缘 HTTPS 生效，首页、制作、购买弹窗及生产 API 已通过公网检查，生产收款已开启。仍待买家完成两种商品的真实付款与下载验收；不新增服务器。实际配置及回退方式见 [Cloudflare 部署记录](CLOUDFLARE.md)。

更新：2026-12-08。正式应用版本 becf4c3 已部署至 /opt/wishly/releases/becf4c3，/opt/wishly/current 指向该版本。wishly-production 已运行并设为开机启动，仅监听 127.0.0.1:8788；使用独立生产数据和正式支付配置，当前 PAYMENTS_ENABLED=1。现有 wishly-sandbox 保持运行。

wishly.asia 的权威 DNS 已切换到 Cloudflare，根域名代理 CNAME 指向 Tunnel。公开链路为 Cloudflare → ECS 回环 8789 的 Nginx → 回环 8788 的 Node。原 ECS 的 80/443 预上线配置保留，源站 Let's Encrypt 证书有效期至 2027-03-07，自动续期与重载已配置但续期演练尚未完成。Cloudflare 边缘证书已启用。备案仍在审核，代理接入不代表备案通过，也未将后端迁往境外。详见 [部署验收记录](../docs/Wishly-上线部署验收-20261208.md)。

## 本轮代码

- `NODE_ENV=production` 与 `ALIPAY_ENV=production` 必须一致；生产网关固定为 `https://openapi.alipay.com/gateway.do`。
- 必须提供 HTTPS `PUBLIC_ORIGIN`、绝对路径的持久数据目录和正式配置；缺失或格式错误立即停止启动，不回退到沙箱。
- 默认 `PAYMENTS_ENABLED=0`。关闭开关阻止创建订单、打开收银台；已存在订单仍可验签查单、接收通知和交付已购文件。
- 生产使用 `production.sqlite`、`PR` 订单和独立 Secure Cookie；沙箱继续 `sandbox.sqlite`、`SB` 订单及原 Cookie。数据库绑定环境、应用和卖家身份，身份不符拒绝启动，不把沙箱已付订单导入正式权益。
- 商品仍为图库规范成品 10 分、个性化成品 99 分。价格与已购版本规则不变，页面布局及制作交互不变。

## 配置文件

| 仓库中的非秘密示例 | 服务器位置／用途 |
| --- | --- |
| `server/production.example.json` | `/etc/wishly/alipay-production.json`：正式 APPID、卖家 PID、密钥文件路径 |
| `deploy/production.env.example` | `/etc/wishly/production.env`：运行参数与收款开关 |
| `deploy/wishly-production.service` | `/etc/systemd/system/wishly-production.service`：独立服务 |
| `deploy/nginx-wishly-production.conf` | Nginx 的 wishly.asia HTTPS 反代配置，全部请求交给 Node |
| `deploy/nginx-wishly-prelaunch.conf` | 保留的源站 80/443 预上线配置：证书验证可用，直接访问业务返回 503 |
| `deploy/nginx-wishly-tunnel.conf`、`deploy/wishly-cloudflare.service` | 当前公开入口：Tunnel → 本机 Nginx 8789 → Node 8788 |
| `deploy/wishly-certificate-reload` | 证书续期成功后检查并重载 Nginx 的 hook |
| `deploy/wishly-backup`、`deploy/wishly-backup.service`、`deploy/wishly-backup.timer` | 已部署的每日生产备份任务，执行后校验完成标记 |

模板含空的应用／卖家编号，不能直接作为可付款配置。正式密钥由商家在服务器私有目录中配置，不发到聊天、仓库或前端。应用运行时仅从指定文件读取；配置和密钥需为服务用户可读、其他用户不可读的普通文件（如属主 wishly，权限 0600；私有目录 0700）。路径必须位于项目目录外，不允许符号链接或内联私钥。

当前 Node SDK 采用公钥模式、PKCS#1 应用私钥和 RSA2，文件要求保留支付宝工具导出的单行原值，不附 PEM 头尾或换行。格式不匹配时由商家使用支付宝官方密钥工具处理，不由 Agent 接收或改写生产私钥。支付宝公钥须属于同一正式应用，不能使用此前聊天中的应用公钥代替。

## 后续部署／源站直连切换顺序

以下为重新部署及备案通过后的源站直连检查步骤；当前公开流量使用上文的 Tunnel 链路，不重复修改已生效的 DNS 或关闭现有生产服务。

1. 核实支付宝商户签约、正式应用审核与网页支付权限，取得非秘密的正式 APPID 和卖家 PID。确认应用公钥已登记且与服务器私钥对应。
2. DNS、证书与 80/443 已准备好。核实备案审核结果及申请内容与实际业务一致，保持业务关闭，直到具备正式发布条件。
3. 将经过验收的发布版本放入 `/opt/wishly/releases/` 并建立 `/opt/wishly/current`；安装依赖。准备 `/var/lib/wishly-production`、其私有原始素材 `assets/` 及服务器配置文件。不要复制沙箱数据库、会话、找回码或订单到生产目录。
4. 以 `PAYMENTS_ENABLED=0` 启动独立生产服务（回环 8788）；确认服务能加载正式配置且不允许创建或继续支付订单。此步骤只验证加载，不表示支付宝权限已验证。
5. 具备正式发布条件后，使用 nginx-wishly-production.conf 替换当前预上线配置，不同时保留两个相同 server_name 的域名配置。先执行 `nginx -t`，成功后再重载。不要将 `art/`、数据库、files/ 或密钥目录设为静态 root。检查首页、制作、购买弹窗、`/payment-return` 和 API 均来自同一正式站点。
6. 确定客服联系方式、退款处理与隐私／保存政策，处理仍可控制的旧公开素材入口。补齐真实沙箱付款与交付验证。
7. 全部条件满足后，将开关设为 `PAYMENTS_ENABLED=1` 并重启生产服务。由商家自愿完成真实小额交易，分别核对 10 分和 99 分的免登录付款、回跳、服务端确认、无水印下载及免费重下。Agent 不代买家付款。

启用前后都应检查签名校验、金额／订单／应用／卖家归属和退款撤权，不以页面回跳参数判定付款成功。不能用模拟网关的测试结果声称生产交易已通过。

## 停止收款、备份及回退

暂停新收款时将开关改为 0 并重启；保留生产配置、数据库和服务，让未决订单继续确认、已购作品继续下载。已打开的支付宝收银台仍可能付款，因此不能仅凭开关将待付订单判为失败。

正式备份命令（在 server 目录运行）：

```sh
node src/backup.mjs /var/lib/wishly-production /var/backups/wishly/production-YYYYMMDD-HHMM production.sqlite
```

备份目录必须尚不存在。确认 COMPLETE.json、数据库完整性和引用文件哈希后再恢复；恢复到新的私有数据目录，保持生产身份，不覆盖沙箱。密钥独立安全备份。回退代码时保留数据和成品；涉及 schema 的回退需先验证兼容性，不能直接让旧版本处理新数据库。每日备份和证书续期任务已安装，实际备份已验证；续期演练尚未完成，需在 HTTP 备案拦截解除后重验。当前没有配置独立告警、异机备份或备份保留清理策略。
